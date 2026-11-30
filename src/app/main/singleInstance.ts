/**
 * One Desktop main per profile. Electron keys the lock on `userData`, so it must be requested after
 * `configureAppUserDataPath()`; `pnpm dev` and the installed app use different profiles and coexist.
 * A process that does not get the lock exits at once with code 0 (the first one is told through
 * `second-instance`), and the caller must skip all start-up work for it.
 */
export function enforceSingleInstance(
  app: Pick<Electron.App, 'requestSingleInstanceLock' | 'exit' | 'on'>,
  onSecondInstance: () => void,
): boolean {
  if (!app.requestSingleInstanceLock()) {
    app.exit(0)
    return false
  }

  app.on('second-instance', () => onSecondInstance())
  return true
}
