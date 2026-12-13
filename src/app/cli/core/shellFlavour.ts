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
 * The value with every command under a `next` key, at any depth, as it leaves the process: first
 * in the one spelling `canonical` gives it (no option value that reads as an option), then
 * rendered for `flavour`. Results and errors leave through this, once. Objects without a command
 * to change are returned as they are.
 */
export function renderNextIn<T>(
  value: T,
  flavour: ShellFlavour,
  canonical?: (line: string) => string,
): T {
  if ((flavour === 'posix' && !canonical) || !value || typeof value !== 'object') {
    return value
  }
  const written = (line: string) => {
    const spelled = canonical ? canonical(line) : line
    return flavour === 'posix' ? spelled : renderShellCommand(spelled, flavour)
  }
  if (Array.isArray(value)) {
    const items = value.map(item => renderNextIn(item, flavour, canonical))
    return (items.some((item, index) => item !== value[index]) ? items : value) as T
  }
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) {
    return value
  }
  const record = value as Record<string, unknown>
  let rendered: Record<string, unknown> | undefined
  for (const [key, item] of Object.entries(record)) {
    let next: unknown
    if (key !== 'next') {
      next = renderNextIn(item, flavour, canonical)
    } else if (isCommand(item)) {
      next = written(item)
    } else if (Array.isArray(item) && item.some(isCommand)) {
      const lines = item.map(entry => (isCommand(entry) ? written(entry) : entry))
      next = lines.some((line, index) => line !== item[index]) ? lines : item
    } else {
      next = renderNextIn(item, flavour, canonical)
    }
    if (next !== item) {
      rendered = { ...(rendered ?? record), [key]: next }
    }
  }
  return (rendered ?? value) as T
}
