import type { TerminalWindowsPty } from '../contracts/dto'

/**
 * The ConPTY description xterm needs, from the OS build ("10.0.26200" style version string).
 * Null off Windows or when the build number cannot be read.
 */
export function parseWindowsPtyMeta(options: {
  platform: string
  systemVersion: string
}): TerminalWindowsPty | null {
  if (options.platform !== 'win32') {
    return null
  }

  const build = Number.parseInt(options.systemVersion.split('.')[2] ?? '', 10)
  if (!Number.isFinite(build) || build <= 0) {
    return null
  }

  return { backend: 'conpty', buildNumber: build }
}
