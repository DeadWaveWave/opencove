import { spawnSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

export const MAX_TRIES = 4
const PAUSE_MS = 1_000

// Runs Electron's own installer up to MAX_TRIES times and returns the last exit code. The installer
// downloads once and does not retry. In a cloud container about a third of the downloads fail on an
// assertion that undici throws from a socket event, which no caller in the same process can catch,
// so each try is a child process. An installed Electron makes the installer exit 0 at once.
export async function installElectron({
  script,
  stdio = 'inherit',
  log = line => process.stderr.write(`${line}\n`),
  sleep = delay,
}) {
  for (let attempt = 1; ; attempt += 1) {
    const { status, signal, error } = spawnSync(process.execPath, [script], { stdio })
    if (status === 0) {
      return 0
    }
    const reason = error?.message ?? (signal ? `signal ${signal}` : `exit code ${status}`)
    log(`[install-electron] try ${attempt} of ${MAX_TRIES} failed: ${reason}`)
    if (attempt === MAX_TRIES) {
      return status ?? 1
    }
    await sleep(PAUSE_MS)
  }
}
