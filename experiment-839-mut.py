import sys
sys.stdout.reconfigure(encoding='utf-8', errors='replace')
import subprocess, re, sys
P = 'src/app/main/cli/cliPathInstaller.ts'
orig = open(P, encoding='utf8').read()
M = [
 ("shim not written", "    await writeFile(shimPath, buildWindowsShellShim(executablePath, cliScriptPath), 'utf8')\n", "    void shimPath\n"),
 ("arguments re-split", '"$CLI_SCRIPT" "$@"\n`\n}\n\nconst NON_ASCII', '"$CLI_SCRIPT" $@\n`\n}\n\nconst NON_ASCII'),
 ("exit code lost", '"$CLI_SCRIPT" "$@"\n`\n}\n\nconst NON_ASCII', '"$CLI_SCRIPT" "$@"\nexit 0\n`\n}\n\nconst NON_ASCII'),
 ("backslash asar not skipped", "*.asar/*|*.asar\\\\\\\\*) ;;", "*.asar/*) ;;"),
 ("existence checks without cygpath", '[ ! -x "$(native "$ELECTRON_BIN")" ]', '[ ! -x "$ELECTRON_BIN" ]'),
 ("script check without cygpath", '[ ! -f "$(native "$CLI_SCRIPT")" ]', '[ ! -f "$CLI_SCRIPT" ]'),
 ("WSL branch removed", "  MINGW*|MSYS*|CYGWIN*) ;;\n  *)", "  *) ;;\n  XX)"),
 ("echo for messages", "printf '%s\\\\n' \"[opencove] OpenCove for Windows is installed at: $ELECTRON_BIN\" >&2", "echo \"[opencove] OpenCove for Windows is installed at: $ELECTRON_BIN\" >&2"),
 ("echo for the not-found message", "printf '%s\\\\n' \"[opencove] CLI entry not found: $CLI_SCRIPT\" >&2", "echo \"[opencove] CLI entry not found: $CLI_SCRIPT\" >&2"),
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
