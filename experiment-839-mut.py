import sys
sys.stdout.reconfigure(encoding='utf-8', errors='replace')
import subprocess, re, sys
P = 'src/app/main/cli/cliPathInstaller.ts'
orig = open(P, encoding='utf8').read()
M = [
 ("double-quoted shim paths", "ELECTRON_BIN=${quoteSh(executablePath)}\nCLI_SCRIPT=${quoteSh(cliScriptPath)}\n\ncase", 'ELECTRON_BIN="${executablePath}"\nCLI_SCRIPT="${cliScriptPath}"\n\ncase'),
 ("no exec", 'ELECTRON_RUN_AS_NODE=1 exec "$ELECTRON_BIN"', 'ELECTRON_RUN_AS_NODE=1 "$ELECTRON_BIN"'),
 ("arguments re-split", '"$CLI_SCRIPT" "$@"\n`\n}\n\nconst NON_ASCII', '"$CLI_SCRIPT" $@\n`\n}\n\nconst NON_ASCII'),
 ("exit code lost", 'exec "$ELECTRON_BIN" "$CLI_SCRIPT" "$@"\n`', '"$ELECTRON_BIN" "$CLI_SCRIPT" "$@"\nexit 0\n`'),
]
for name, a, b in M:
    if a not in orig:
        print('MUTATION', name, '=> NO MATCH', flush=True); continue
    open(P, 'w', encoding='utf8', newline='').write(orig.replace(a, b, 1))
    r = subprocess.run('pnpm exec vitest run tests/unit/app/cliPathInstaller.gitbash.windows.spec.ts --pool=forks --maxWorkers=1', shell=True, capture_output=True, text=True, encoding='utf8', errors='replace')
    out = re.sub(r'\x1b\[[0-9;]*m', '', r.stdout + r.stderr)
    fails = sorted(set(re.findall(r'^\s+×\s+(.*?)\s+\d+ms', out, re.M)))
    summary = re.findall(r'Tests\s+(.*)', out)
    print('MUTATION', name, '=>', 'KILLED' if r.returncode else 'SURVIVED', '|', summary[-1] if summary else '', '|', fails[:4], flush=True)
open(P, 'w', encoding='utf8', newline='').write(orig)
