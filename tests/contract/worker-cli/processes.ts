import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)

/** Only descendants of this fixture's Worker are owned; never inspect/kill by process name. */
export async function descendants(workerPid: number): Promise<number[]> {
  let rows: number[][]
  if (process.platform === 'win32') {
    const { stdout } = await exec('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId | ConvertTo-Json -Compress',
    ])
    const values = JSON.parse(stdout) as Array<{ ProcessId: number; ParentProcessId: number }>
    rows = values.map(row => [row.ProcessId, row.ParentProcessId])
  } else {
    const { stdout } = await exec('ps', ['-axo', 'pid=,ppid='])
    rows = stdout
      .trim()
      .split('\n')
      .map(line => line.trim().split(/\s+/).map(Number))
  }
  const owned = new Set([workerPid])
  let added = true
  while (added) {
    added = false
    for (const [pid, ppid] of rows) {
      if (owned.has(ppid) && !owned.has(pid)) {
        owned.add(pid)
        added = true
      }
    }
  }
  return [...owned]
}

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') {
      return false
    }
    throw error
  }
}

/**
 * The processes started since `before` that stay: sampled until three samples in a row agree.
 * The Worker also runs helpers for a moment (git, a shell's start-up child); a census taken while
 * one runs would count it as the session's own process, and it ends by itself.
 */
export async function settledNewProcesses(
  liveProcesses: () => Promise<number[]>,
  before: ReadonlySet<number>,
): Promise<number[]> {
  const deadline = Date.now() + 15_000
  let agreeing = 0
  let previous = ''
  for (;;) {
    // eslint-disable-next-line no-await-in-loop -- Each sample is compared with the one before it.
    const current = (await liveProcesses()).filter(pid => !before.has(pid)).sort((a, b) => a - b)
    const key = current.join(',')
    agreeing = current.length > 0 && key === previous ? agreeing + 1 : 0
    if (agreeing >= 2 || Date.now() > deadline) {
      return current
    }
    previous = key
    // eslint-disable-next-line no-await-in-loop
    await new Promise(resolve => setTimeout(resolve, 250))
  }
}
