import subprocess, re, sys, os, shutil
sys.stdout.reconfigure(encoding='utf-8', errors='replace')
P = 'src/app/main/cli/cliPathInstaller.ts'
orig = open(P, encoding='utf8').read()
lo = orig.index('export function buildWindowsShellShim')
hi = orig.index('const NON_ASCII')
SHIM_RUN = '"$CLI_SCRIPT" "$@"\n`\n}\n\nconst NON_ASCII'
WRITE = "await writeFile(shimPath, buildWindowsShellShim(executablePath, cliScriptPath), 'utf8')"
M = [
 ("W1 cygpath back in, both checks (73d9ab2f reverted)",
  [('if [ ! -x "$ELECTRON_BIN" ]; then\n  printf \'%s\\\\n\' "[opencove] OpenCove executable', 'native() { cygpath -u "$1" 2>/dev/null || printf \'%s\\\\n\' "$1"; }\n\nif [ ! -x "$(native "$ELECTRON_BIN")" ]; then\n  printf \'%s\\\\n\' "[opencove] OpenCove executable'),
   ('if [ ! -f "$CLI_SCRIPT" ]; then\n      printf \'%s\\\\n\' "[opencove] CLI entry', 'if [ ! -f "$(native "$CLI_SCRIPT")" ]; then\n      printf \'%s\\\\n\' "[opencove] CLI entry')]),
 ("W2 echo for the WSL message", [('printf \'%s\\\\n\' "[opencove] OpenCove for Windows is installed at: $ELECTRON_BIN" >&2', 'echo "[opencove] OpenCove for Windows is installed at: $ELECTRON_BIN" >&2')]),
 ("W3 echo for the missing-exe message", [('printf \'%s\\\\n\' "[opencove] OpenCove executable not found: $ELECTRON_BIN" >&2', 'echo "[opencove] OpenCove executable not found: $ELECTRON_BIN" >&2')]),
 ("W4 echo for the missing-script message", [('printf \'%s\\\\n\' "[opencove] CLI entry not found: $CLI_SCRIPT" >&2', 'echo "[opencove] CLI entry not found: $CLI_SCRIPT" >&2')]),
 ("W5 arguments re-split ($@ unquoted)", [(SHIM_RUN, '"$CLI_SCRIPT" $@\n`\n}\n\nconst NON_ASCII')]),
 ("W6 arguments joined (\"$*\")", [(SHIM_RUN, '"$CLI_SCRIPT" "$*"\n`\n}\n\nconst NON_ASCII')]),
 ("W7 exit code lost (exit 0)", [(SHIM_RUN, '"$CLI_SCRIPT" "$@"\nexit 0\n`\n}\n\nconst NON_ASCII')]),
 ("W8 WSL branch removed (non-MSYS runs the program)", [('  MINGW*|MSYS*|CYGWIN*) ;;\n  *)', '  *) ;;\n  XX)')]),
 ("W9 WSL exit code 1", [('    exit 127\n', '    exit 1\n')]),
 ("W10 shim written CRLF", [(WRITE, "await writeFile(shimPath, buildWindowsShellShim(executablePath, cliScriptPath).replaceAll('\\n', '\\r\\n'), 'utf8')")]),
 ("W11 shim written latin1", [(WRITE, "await writeFile(shimPath, buildWindowsShellShim(executablePath, cliScriptPath), 'latin1')")]),
 ("W12 shim written with BOM", [(WRITE, "await writeFile(shimPath, '\\ufeff' + buildWindowsShellShim(executablePath, cliScriptPath), 'utf8')")]),
 ("W13 shim exe check removed", [('esac\n\nif [ ! -x "$ELECTRON_BIN" ]; then', 'esac\n\nif false; then')]),
 ("W14 shim script check removed", [('*.asar/*|*.asar\\\\\\\\*) ;;\n  *)\n    if [ ! -f "$CLI_SCRIPT" ]; then', '*.asar/*|*.asar\\\\\\\\*) ;;\n  *)\n    if false; then')]),
 ("W15 MINGW* pattern removed", [('  MINGW*|MSYS*|CYGWIN*) ;;', '  MSYS*|CYGWIN*) ;;')]),
 ("W16 ELECTRON_RUN_AS_NODE exported (leak attempt)", [('ELECTRON_RUN_AS_NODE=1 "$ELECTRON_BIN" "$CLI_SCRIPT" "$@"\n`\n}\n\nconst NON_ASCII', 'export ELECTRON_RUN_AS_NODE=1\n"$ELECTRON_BIN" "$CLI_SCRIPT" "$@"\n`\n}\n\nconst NON_ASCII')]),
 ("W17 shim paths double-quoted", [('ELECTRON_BIN=${quoteSh(executablePath)}\nCLI_SCRIPT=${quoteSh(cliScriptPath)}\n\ncase "$(uname', 'ELECTRON_BIN="${executablePath}"\nCLI_SCRIPT="${cliScriptPath}"\n\ncase "$(uname')]),
 ("W18 shim first line #!/bin/bash -> missing (no shebang)", [('return `#!/bin/sh\n# ${CLI_WRAPPER_MARKER}\n# ${CLI_WRAPPER_OWNER_KEY}=${CLI_WRAPPER_OWNER_DESKTOP}\n# ${CLI_WRAPPER_KIND_KEY}=runtime\n# ${CLI_WRAPPER_ELECTRON_BIN_KEY}=${executablePath}\n# ${CLI_WRAPPER_CLI_SCRIPT_KEY}=${cliScriptPath}\n\nELECTRON_BIN=${quoteSh(executablePath)}\nCLI_SCRIPT=${quoteSh(cliScriptPath)}\n\ncase', 'return `# ${CLI_WRAPPER_MARKER}\n# ${CLI_WRAPPER_OWNER_KEY}=${CLI_WRAPPER_OWNER_DESKTOP}\n# ${CLI_WRAPPER_KIND_KEY}=runtime\n# ${CLI_WRAPPER_ELECTRON_BIN_KEY}=${executablePath}\n# ${CLI_WRAPPER_CLI_SCRIPT_KEY}=${cliScriptPath}\n\nELECTRON_BIN=${quoteSh(executablePath)}\nCLI_SCRIPT=${quoteSh(cliScriptPath)}\n\ncase')]),
]
only = sys.argv[1] if len(sys.argv) > 1 else None
spec = os.environ.get('SPEC', 'tests/unit/app/cliPathInstaller.gitbash.windows.spec.ts')
dry = os.environ.get('DRY') == '1'
for name, subs in M:
    text = orig
    ok = True
    for a, b in subs:
        i = text.find(a)
        if i < 0 or (('shimPath' not in a) and not (lo <= i < hi)):
            print('MUTATION', name, '=> NO MATCH IN SHIM', flush=True); ok = False; break
        text = text[:i] + b + text[i+len(a):]
    if not ok:
        continue
    if dry:
        print('MUTATION', name, '=> applies', flush=True); continue
    open(P, 'w', encoding='utf8', newline='').write(text)
    r = subprocess.run(f'pnpm exec vitest run {spec} --pool=forks --maxWorkers=1', shell=True, capture_output=True, text=True, encoding='utf8', errors='replace')
    out = re.sub(r'\x1b\[[0-9;]*m', '', r.stdout + r.stderr)
    fails = sorted(set(re.findall(r'^\s+×\s+(.*?)\s+\d+ms', out, re.M)))
    summary = re.findall(r'^\s*Tests\s+(.*)$', out, re.M)
    print('MUTATION', name, '=>', 'KILLED' if r.returncode else 'SURVIVED', '|', summary[-1] if summary else '', '|', [f[:110] for f in fails[:4]], flush=True)
    open(P, 'w', encoding='utf8', newline='').write(orig)
