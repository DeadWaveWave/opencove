import { pathToFileURL } from 'node:url'
import path from 'node:path'
import { usage } from './errors'

function exampleUri(value: string): string {
  // Suggestions only: never resolve a relative path against the CLI process cwd.
  if (/^[a-z]:[\\/]/i.test(value) || value.startsWith('\\\\')) {
    return pathToFileURL(value, { windows: true }).href
  }
  if (value.startsWith('/')) {
    return pathToFileURL(value, { windows: false }).href
  }
  if (!/^[a-z][a-z\d+.-]*:/i.test(value)) {
    return pathToFileURL(path.posix.resolve('/path/to/project', value), { windows: false }).href
  }
  return 'file:///path/to/project/README.md'
}

/** Beside a suggested mount list, which outside OpenCove needs the project. */
export const PROJECT_OF_MOUNTS_HINT =
  'The mount list is that of one project: outside OpenCove it needs --project with an ID from the project list.'

/** File-URI wire fields, including generic API calls, are validated before IO. */
export function validateUriInputs(id: string, input: unknown): void {
  if (
    !/^(filesystem|gitWorktree)\./.test(id) &&
    !['session.launchAgentInMount', 'pty.spawnInMount'].includes(id)
  ) {
    return
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return
  }
  for (const [key, value] of Object.entries(input)) {
    if (
      !/^(uri|\w+Uri)$/.test(key) ||
      value === undefined ||
      (key === 'cwdUri' && value === null)
    ) {
      continue
    }
    let valid = false
    if (typeof value === 'string' && /^file:\/\//i.test(value.trim())) {
      try {
        const url = new URL(value)
        valid = url.protocol === 'file:' && url.pathname.startsWith('/')
      } catch {
        /* Present the same actionable diagnostic for malformed URLs. */
      }
    }
    if (!valid) {
      usage(
        `Invalid input for ${id}: ${key} expects an absolute file:// URI; received ${JSON.stringify(value)}.`,
        `For example: ${exampleUri(typeof value === 'string' ? value : '')}. Use the target's approved root URI, not the CLI working directory. ${PROJECT_OF_MOUNTS_HINT}`,
        ['opencove mount list --fields mountId,rootUri', 'opencove project list'],
      )
    }
  }
}

const SCHEME = /^[a-z][a-z\d+.-]+:/i
const WINDOWS_ABSOLUTE = /^([a-z]:[\\/]|\\\\)/i

/**
 * A location as the Worker's file operations take it: a URI unchanged; an absolute path, in its own
 * flavour (a Windows CLI may drive a POSIX Worker and back), as a percent-encoded file URI; a
 * relative path resolved against the CLI's working directory first. `~` is the shell's job.
 *
 * A path is taken as written, spaces at either end included: "draft.txt " and "draft.txt" name two
 * files, and a write to one must never land on the other. A URI holds no raw space (one in a name
 * is %20), so a space at its ends is not part of it.
 */
export function locationUri(
  value: string,
  cwd: string,
  paths: Pick<typeof path, 'resolve' | 'sep'> = path,
): string {
  const uri = value.trim()
  if (SCHEME.test(uri)) {
    return uri
  }
  if (WINDOWS_ABSOLUTE.test(value)) {
    return pathToFileURL(value, { windows: true }).href
  }
  if (value.startsWith('/')) {
    return pathToFileURL(value, { windows: false }).href
  }
  const windows = paths.sep === '\\'
  return pathToFileURL(paths.resolve(cwd, value), { windows }).href
}
