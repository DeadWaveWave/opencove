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

/**
 * Reads a ConPTY answer from untrusted data without collapsing its three states: an object is a
 * ConPTY host, `null` a host without one, `undefined` no usable answer (absent or malformed).
 */
export function normalizeWindowsPty(value: unknown): TerminalWindowsPty | null | undefined {
  if (value === null) {
    return null
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    return undefined
  }
  const { backend, buildNumber } = value as { backend?: unknown; buildNumber?: unknown }
  return backend === 'conpty' &&
    typeof buildNumber === 'number' &&
    Number.isInteger(buildNumber) &&
    buildNumber > 0
    ? { backend, buildNumber }
    : undefined
}
