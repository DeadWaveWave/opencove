import { terminalEnvironment } from '../../../../shared/runtime/terminalEnvironment.mjs'
import { posix } from 'node:path'
import { AGENT_PROVIDER_IDS } from '../../../../shared/contracts/dto/agent'
import {
  isTerminalAgentShimProvider,
  type TerminalAgentShimProvider,
} from '../../../../shared/contracts/agentProviderDescriptors'
import { resolveAgentCliCommand } from '../cli/AgentCommandFactory'

/** The command each shimmed provider is typed as, derived from the provider table. */
export const TERMINAL_AGENT_SHIM_COMMANDS: Readonly<Record<TerminalAgentShimProvider, string>> =
  Object.fromEntries(
    AGENT_PROVIDER_IDS.filter(isTerminalAgentShimProvider).map(provider => [
      provider,
      resolveAgentCliCommand(provider),
    ]),
  ) as Record<TerminalAgentShimProvider, string>

export const terminalAgentLauncherScript = String.raw`
import { accessSync, constants, realpathSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Declared before the top-level await below, which runs the launch before later bindings.
const PROVIDER_COMMANDS = ${JSON.stringify(TERMINAL_AGENT_SHIM_COMMANDS)};
const operation = process.argv[2];
if (operation === '--prepare-windows') await prepareWindows(process.argv[3], process.argv[4], process.argv.slice(5));
else if (operation === '--complete-windows') await completeWindows(process.argv[3]);
else await launch(operation, process.argv.slice(3));

async function launch(providerArgument, userArgs) {
  const provider = normalizeProvider(providerArgument);
  const executable = findExecutable(providerCommand(provider), ownShimDirectories());
  if (!executable) {
    process.stderr.write('OpenCove could not resolve the real ' + providerCommand(provider) + ' executable.\n');
    process.exitCode = 127;
    return;
  }
  const invocationId = randomUUID();
  const plan = await prepare(provider, executable, invocationId, userArgs);
  const environment = { ...process.env };
  delete environment.ELECTRON_RUN_AS_NODE;
  Object.assign(environment, plan?.env || {});
  const child = spawn(executable, [...(plan?.args || []), ...userArgs], {
    env: environment,
    stdio: 'inherit',
    windowsHide: false
  });
  const signals = ['SIGHUP', 'SIGINT', 'SIGTERM'];
  const handlers = new Map();
  let escalationTimer = null;
  let shutdownSignal = null;
  for (const signal of signals) {
    const handler = () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      if (shutdownSignal !== null) {
        try { child.kill('SIGKILL'); } catch {}
        return;
      }
      shutdownSignal = signal;
      try { child.kill(signal); } catch {}
      escalationTimer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) {
          try { child.kill('SIGKILL'); } catch {}
        }
      }, 1500);
    };
    handlers.set(signal, handler);
    try { process.on(signal, handler); } catch {}
  }
  const result = await new Promise((resolveResult) => {
    child.once('error', () => resolveResult({ code: 127, signal: null }));
    child.once('exit', (code, signal) => resolveResult({ code, signal }));
  });
  for (const [signal, handler] of handlers) {
    try { process.off(signal, handler); } catch {}
  }
  if (escalationTimer) clearTimeout(escalationTimer);
  if (plan) await complete(invocationId, plan.generation);
  process.exitCode = result.code ?? signalExitCode(result.signal);
}

async function prepareWindows(providerArgument, planPath, userArgs) {
  const provider = normalizeProvider(providerArgument);
  const executable = findExecutable(providerCommand(provider), ownShimDirectories());
  if (!executable || !planPath) process.exit(127);
  const invocationId = randomUUID();
  const plan = await prepare(provider, executable, invocationId, userArgs);
  writeFileSync(planPath, JSON.stringify({
    executable,
    args: plan?.args || [],
    env: plan?.env || {},
    endpoint: process.env.OPENCOVE_TERMINAL_AGENT_ENDPOINT || '',
    token: process.env.OPENCOVE_TERMINAL_AGENT_TOKEN || '',
    invocationId,
    generation: plan?.generation || null
  }), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
}

async function completeWindows(planPath) {
  if (!planPath) return;
  try {
    const plan = JSON.parse(readFileSync(planPath, 'utf8'));
    if (plan.generation) await reportComplete(plan.endpoint, plan.token, plan.invocationId, plan.generation);
  } catch {}
  try { unlinkSync(planPath); } catch {}
}

async function prepare(provider, executablePath, invocationId, userArgs) {
  const endpoint = process.env.OPENCOVE_TERMINAL_AGENT_ENDPOINT;
  const token = process.env.OPENCOVE_TERMINAL_AGENT_TOKEN;
  if (!endpoint || !token || process.env.OPENCOVE_PI_STATUS_OWNER_PID) return null;
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-opencove-terminal-agent-token': token },
      body: JSON.stringify({
        operation: 'prepare', provider, invocationId, cwd: process.cwd(), executablePath,
        arguments: userArgs, environment: process.env
      }),
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) return null;
    const value = await response.json();
    if (!value || value.ok !== true || !Array.isArray(value.args) || !validEnv(value.env) ||
        !Number.isSafeInteger(value.generation) || value.generation < 1) return null;
    if (!value.args.every((argument) => typeof argument === 'string')) return null;
    return { args: value.args, env: value.env, generation: value.generation };
  } catch { return null; }
}

async function complete(invocationId, generation) {
  await reportComplete(
    process.env.OPENCOVE_TERMINAL_AGENT_ENDPOINT,
    process.env.OPENCOVE_TERMINAL_AGENT_TOKEN,
    invocationId,
    generation
  );
}

async function reportComplete(endpoint, token, invocationId, generation) {
  if (!endpoint || !token) return;
  try {
    await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-opencove-terminal-agent-token': token },
      body: JSON.stringify({ operation: 'complete', invocationId, generation }),
      signal: AbortSignal.timeout(750)
    });
  } catch {}
}

function findExecutable(name, shimDirectories) {
  const skipped = new Set(shimDirectories.filter(Boolean).map(canonical));
  const entries = String(process.env.PATH || '').split(delimiter);
  const extensions = process.platform === 'win32'
    ? String(process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';')
    : [''];
  for (const directory of entries) {
    if (skipped.has(canonical(directory))) continue;
    for (const extension of extensions) {
      const candidate = join(directory, process.platform === 'win32' ? name + extension.toLowerCase() : name);
      try {
        accessSync(candidate, process.platform === 'win32' ? constants.F_OK : constants.X_OK);
        return resolve(candidate);
      } catch {}
    }
  }
  return null;
}

function canonical(value) {
  try { return normalizeCase(realpathSync(value)); }
  catch { return normalizeCase(resolve(value)); }
}

function normalizeCase(value) { return process.platform === 'win32' ? value.toLowerCase() : value; }
// The launcher's own provider shims live next to it. Skip them even when the environment does
// not name them, or a shim on PATH would resolve back to this launcher forever.
function ownShimDirectories() {
  return [
    process.env.OPENCOVE_TERMINAL_AGENT_SHIM_DIRECTORY || '',
    join(dirname(fileURLToPath(import.meta.url)), 'bin'),
  ];
}
function normalizeProvider(value) {
  for (const [provider, command] of Object.entries(PROVIDER_COMMANDS)) {
    if (value === provider || value === command) return provider;
  }
  throw new Error('Unsupported terminal Agent provider.');
}
function providerCommand(provider) { return PROVIDER_COMMANDS[provider]; }
function validEnv(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.values(value).every((entry) => typeof entry === 'string');
}
function signalExitCode(signal) {
  if (signal === 'SIGHUP') return 129;
  if (signal === 'SIGINT') return 130;
  if (signal === 'SIGTERM') return 143;
  if (signal === 'SIGKILL') return 137;
  return signal ? 128 : 0;
}
`.trimStart()

export function createPosixShimScript(
  runtimeExecutable: string,
  launcherPath: string,
  providerCommand: string,
): string {
  return [
    '#!/bin/sh',
    `exec env ELECTRON_RUN_AS_NODE=1 ${quotePosix(runtimeExecutable)} ${quotePosix(
      launcherPath,
    )} ${providerCommand} "$@"`,
    '',
  ].join('\n')
}

export function createPowerShellShimScript(
  runtimeExecutable: string,
  launcherPath: string,
  providerCommand: string,
  planDirectory: string,
): string {
  const runtime = quotePowerShell(runtimeExecutable)
  const launcher = quotePowerShell(launcherPath)
  const plans = quotePowerShell(planDirectory)
  return [
    // Windows PowerShell 5.1 assumes ANSI without a BOM; profile and runtime paths may be Unicode.
    `\uFEFF$planDirectory = ${plans}`,
    '$planPath = [System.IO.Path]::Combine($planDirectory, ([System.Guid]::NewGuid().ToString("N") + ".json"))',
    '$originalElectronRunAsNode = $env:ELECTRON_RUN_AS_NODE',
    '$providerExitCode = 1',
    'try {',
    '  $env:ELECTRON_RUN_AS_NODE = "1"',
    // Electron is a GUI executable on Windows; a pipeline makes PowerShell await its exit.
    `  & ${runtime} ${launcher} --prepare-windows ${providerCommand} $planPath @args | Out-Host`,
    '  if ($LASTEXITCODE -ne 0) { $providerExitCode = $LASTEXITCODE; exit $providerExitCode }',
    '  $plan = Get-Content -LiteralPath $planPath -Raw -Encoding UTF8 -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop',
    '  if ($null -eq $originalElectronRunAsNode) { Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue } else { $env:ELECTRON_RUN_AS_NODE = $originalElectronRunAsNode }',
    '  foreach ($property in $plan.env.PSObject.Properties) {',
    '    [Environment]::SetEnvironmentVariable($property.Name, [string]$property.Value, "Process")',
    '  }',
    '  & $plan.executable @($plan.args) @args',
    '  $providerExitCode = $LASTEXITCODE',
    '} finally {',
    '  $env:ELECTRON_RUN_AS_NODE = "1"',
    `  & ${runtime} ${launcher} --complete-windows $planPath | Out-Host`,
    '  if ($null -eq $originalElectronRunAsNode) { Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue } else { $env:ELECTRON_RUN_AS_NODE = $originalElectronRunAsNode }',
    '}',
    'exit $providerExitCode',
    '',
  ].join('\r\n')
}

// Keep batch source ASCII: expand the colocated script's path at runtime, not via a code page.
export const terminalAgentCmdShimScript = [
  '@echo off',
  'powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dpn0.ps1" %*',
  'exit /b %ERRORLEVEL%',
  '',
].join('\r\n')

export const terminalAgentPosixShellLauncherScript = [
  '#!/bin/sh',
  'real_shell=${OPENCOVE_TERMINAL_AGENT_REAL_SHELL:-${SHELL:-/bin/sh}}',
  'shell_name=${real_shell##*/}',
  'case "$shell_name" in',
  '  bash)',
  '    exec "$real_shell" --noprofile --rcfile "$OPENCOVE_TERMINAL_AGENT_BASH_RC" -i "$@"',
  '    ;;',
  '  zsh)',
  '    export ZDOTDIR="$OPENCOVE_TERMINAL_AGENT_ZSH_DOT_DIRECTORY"',
  '    exec "$real_shell" -i "$@"',
  '    ;;',
  '  *) exec "$real_shell" "$@" ;;',
  'esac',
  '',
].join('\n')

// Shared by Bash and every Zsh startup relay; use builtins even when user PATH is empty.
// Prepend providers first, then the CLI, removing only our own duplicate entries.
const restoreSessionShimPaths = [
  'for _opencove_directory in "${OPENCOVE_TERMINAL_AGENT_SHIM_DIRECTORY:-}" "${OPENCOVE_CLI_SHIM_DIRECTORY:-}"; do',
  '  [ -n "$_opencove_directory" ] || continue',
  '  _opencove_remaining_path=$PATH',
  '  _opencove_filtered_path=',
  '  _opencove_path_separator=',
  '  while :; do',
  '    _opencove_path_entry=${_opencove_remaining_path%%:*}',
  '    if [ "$_opencove_path_entry" != "$_opencove_directory" ]; then',
  '      _opencove_filtered_path="$_opencove_filtered_path$_opencove_path_separator$_opencove_path_entry"',
  '      _opencove_path_separator=:',
  '    fi',
  '    case "$_opencove_remaining_path" in',
  '      *:*) _opencove_remaining_path=${_opencove_remaining_path#*:} ;;',
  '      *) break ;;',
  '    esac',
  '  done',
  '  export PATH="$_opencove_directory${_opencove_path_separator:+:$_opencove_filtered_path}"',
  'done',
  'unset _opencove_directory _opencove_remaining_path _opencove_filtered_path _opencove_path_separator _opencove_path_entry',
]

export const terminalAgentBashRcScript = [
  '_opencove_user_bash_rc=${HOME:+$HOME/.bashrc}',
  'if [ -n "$_opencove_user_bash_rc" ] && [ -r "$_opencove_user_bash_rc" ] && [ "$_opencove_user_bash_rc" != "$OPENCOVE_TERMINAL_AGENT_BASH_RC" ]; then',
  '  . "$_opencove_user_bash_rc"',
  'fi',
  ...restoreSessionShimPaths,
  'unset _opencove_user_bash_rc',
  '',
].join('\n')

export const terminalAgentZshEnvScript = [
  '_opencove_wrapper_zdotdir=$OPENCOVE_TERMINAL_AGENT_ZSH_DOT_DIRECTORY',
  '_opencove_user_zdotdir=${OPENCOVE_TERMINAL_AGENT_ORIGINAL_ZDOTDIR:-${HOME:-}}',
  'if [ -n "$_opencove_user_zdotdir" ] && [ "$_opencove_user_zdotdir" != "$_opencove_wrapper_zdotdir" ] && [ -r "$_opencove_user_zdotdir/.zshenv" ]; then',
  '  export ZDOTDIR="$_opencove_user_zdotdir"',
  '  . "$_opencove_user_zdotdir/.zshenv"',
  '  _opencove_user_zdotdir=${ZDOTDIR:-${HOME:-}}',
  'fi',
  ...restoreSessionShimPaths,
  `export ${terminalEnvironment.terminalAgentUserZdotdir}="$_opencove_user_zdotdir"`,
  'export ZDOTDIR="$_opencove_wrapper_zdotdir"',
  'unset _opencove_user_zdotdir _opencove_wrapper_zdotdir',
  '',
].join('\n')

export const terminalAgentZshProfileScript = createZshStartupRelay('.zprofile', true, false)
export const terminalAgentZshRcScript = createZshStartupRelay('.zshrc', true, true)
export const terminalAgentZshLoginScript = createZshStartupRelay('.zlogin', true, false)

function createZshStartupRelay(
  startupFile: string,
  prependShimPath: boolean,
  restoreOnlyForNonLogin: boolean,
): string {
  const userStartupPath = posix.join('$_opencove_user_zdotdir', startupFile)
  return [
    '_opencove_wrapper_zdotdir=$OPENCOVE_TERMINAL_AGENT_ZSH_DOT_DIRECTORY',
    '_opencove_user_zdotdir=${OPENCOVE_TERMINAL_AGENT_USER_ZDOTDIR:-${OPENCOVE_TERMINAL_AGENT_ORIGINAL_ZDOTDIR:-${HOME:-}}}',
    `if [ -n "$_opencove_user_zdotdir" ] && [ "$_opencove_user_zdotdir" != "$_opencove_wrapper_zdotdir" ] && [ -r "${userStartupPath}" ]; then`,
    '  export ZDOTDIR="$_opencove_user_zdotdir"',
    `  . "${userStartupPath}"`,
    '  _opencove_user_zdotdir=${ZDOTDIR:-$_opencove_user_zdotdir}',
    'fi',
    `export ${terminalEnvironment.terminalAgentUserZdotdir}="$_opencove_user_zdotdir"`,
    ...(prependShimPath ? restoreSessionShimPaths : []),
    ...(restoreOnlyForNonLogin
      ? [
          'if [[ ! -o login ]]; then export ZDOTDIR="$_opencove_user_zdotdir"; else export ZDOTDIR="$_opencove_wrapper_zdotdir"; fi',
        ]
      : [
          startupFile === '.zlogin'
            ? 'export ZDOTDIR="$_opencove_user_zdotdir"'
            : 'export ZDOTDIR="$_opencove_wrapper_zdotdir"',
        ]),
    'unset _opencove_user_zdotdir _opencove_wrapper_zdotdir',
    '',
  ].join('\n')
}

function quotePosix(value: string): string {
  return `'${value.replaceAll("'", `'"'"'`)}'`
}

function quotePowerShell(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}
