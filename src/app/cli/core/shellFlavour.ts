import { renderShellCommand, type ShellFlavour } from '../../../shared/utils/shellCommand'

/**
 * The shell the caller pastes `next` into: `OPENCOVE_SHELL=posix|powershell` wins; Windows without
 * `SHELL` or `MSYSTEM` (Git Bash sets them) is PowerShell; everything else is POSIX.
 */
export function shellFlavour(
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform = process.platform,
): ShellFlavour {
  const chosen = env.OPENCOVE_SHELL?.trim().toLowerCase()
  if (chosen === 'posix' || chosen === 'powershell') {
    return chosen
  }
  return platform === 'win32' && !env.SHELL && !env.MSYSTEM ? 'powershell' : 'posix'
}

const isCommand = (value: unknown): value is string =>
  typeof value === 'string' && value.startsWith('opencove ')

/**
 * The value with every command under a `next` key, at any depth, rendered for `flavour`. Results
 * and errors leave the process through this, once; the builders write the canonical form. Objects
 * without a command to change are returned as they are.
 */
export function renderNextIn<T>(value: T, flavour: ShellFlavour): T {
  if (flavour === 'posix' || !value || typeof value !== 'object') {
    return value
  }
  if (Array.isArray(value)) {
    const items = value.map(item => renderNextIn(item, flavour))
    return (items.some((item, index) => item !== value[index]) ? items : value) as T
  }
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) {
    return value
  }
  const record = value as Record<string, unknown>
  let rendered: Record<string, unknown> | undefined
  for (const [key, item] of Object.entries(record)) {
    const next =
      key !== 'next'
        ? renderNextIn(item, flavour)
        : isCommand(item)
          ? renderShellCommand(item, flavour)
          : Array.isArray(item) && item.some(isCommand)
            ? item.map(entry => (isCommand(entry) ? renderShellCommand(entry, flavour) : entry))
            : renderNextIn(item, flavour)
    if (next !== item) {
      rendered = { ...(rendered ?? record), [key]: next }
    }
  }
  return (rendered ?? value) as T
}
