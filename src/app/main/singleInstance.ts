import { mkdtempSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'

/**
 * One Desktop main per profile. Electron keys the lock on `userData`, so it must be requested after
 * `configureAppUserDataPath()`; `pnpm dev` and the installed app use different profiles and coexist.
 * A process that does not get the lock exits at once with code 0 (the first one is told through
 * `second-instance`), and the caller must skip all start-up work for it.
 *
 * Throws when this profile folder cannot hold a lock: Electron answers `false` then too, but there is
 * no first process that would show itself.
 */
export function enforceSingleInstance(
  app: Pick<Electron.App, 'requestSingleInstanceLock' | 'getPath' | 'exit' | 'on'>,
  onSecondInstance: () => void,
): boolean {
  if (!app.requestSingleInstanceLock()) {
    const written = mkdtempSync(join(app.getPath('userData'), 'write-check-'))
    try {
      rmdirSync(written)
    } catch {
      // The folder can be written to, so there is a first process. A scanner may hold the new one.
    }
    app.exit(0)
    return false
  }

  app.on('second-instance', () => onSecondInstance())
  return true
}
