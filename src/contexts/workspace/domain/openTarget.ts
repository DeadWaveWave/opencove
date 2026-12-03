import type {
  CustomWorkspacePathOpenerId,
  OpenTarget,
  OpenTargetFieldError,
} from '../../../shared/contracts/dto'

/**
 * Custom "Open in" targets: the pure rules. A target is a program plus an argument list; every
 * argument becomes exactly one argv element, so nothing here ever builds a command line.
 */

export const OPEN_TARGET_LIMITS = {
  maxTargets: 50,
  maxName: 80,
  maxProgram: 4096,
  maxArgs: 32,
  maxArgLength: 4096,
} as const

export const OPEN_TARGET_STORE_VERSION = 1

const CUSTOM_OPENER_PREFIX = 'custom:'
const TARGET_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/
// NUL, C0 controls and DEL. Arguments are one per line in Settings, so a newline is never data.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/

export function toCustomOpenerId(targetId: string): CustomWorkspacePathOpenerId {
  return `${CUSTOM_OPENER_PREFIX}${targetId}`
}

export function parseCustomOpenerId(openerId: string): string | null {
  if (!openerId.startsWith(CUSTOM_OPENER_PREFIX)) {
    return null
  }

  const targetId = openerId.slice(CUSTOM_OPENER_PREFIX.length)
  return TARGET_ID_PATTERN.test(targetId) ? targetId : null
}

export type OpenTargetArgPart =
  | { type: 'text'; value: string }
  | { type: 'path' }
  | { type: 'projectRoot' }
  | { type: 'match'; glob: string }

function isValidGlob(glob: string): boolean {
  return (
    glob.length > 0 &&
    !glob.includes('/') &&
    !glob.includes('\\') &&
    !glob.includes('..') &&
    !glob.includes('{') &&
    !glob.includes('}') &&
    !CONTROL_CHARACTERS.test(glob)
  )
}

/**
 * Splits an argument into text and placeholders: `{path}`, `{projectRoot}`, `{match:GLOB}`, and
 * `{{` / `}}` for literal braces. Returns null for anything else that uses a brace.
 */
export function parseOpenTargetArg(arg: string): OpenTargetArgPart[] | null {
  const parts: OpenTargetArgPart[] = []
  let text = ''
  const flush = () => {
    if (text.length > 0) {
      parts.push({ type: 'text', value: text })
      text = ''
    }
  }

  for (let index = 0; index < arg.length; index += 1) {
    const char = arg[index]
    const next = arg[index + 1]

    if (char === '{' && next === '{') {
      text += '{'
      index += 1
      continue
    }

    if (char === '}' && next === '}') {
      text += '}'
      index += 1
      continue
    }

    if (char === '}') {
      return null
    }

    if (char !== '{') {
      text += char
      continue
    }

    const end = arg.indexOf('}', index + 1)
    if (end === -1) {
      return null
    }

    const token = arg.slice(index + 1, end)
    flush()
    if (token === 'path') {
      parts.push({ type: 'path' })
    } else if (token === 'projectRoot') {
      parts.push({ type: 'projectRoot' })
    } else if (token.startsWith('match:') && isValidGlob(token.slice('match:'.length))) {
      parts.push({ type: 'match', glob: token.slice('match:'.length) })
    } else {
      return null
    }
    index = end
  }

  flush()
  return parts
}

export function collectOpenTargetMatchGlobs(args: readonly string[]): string[] {
  const globs = new Set<string>()
  for (const arg of args) {
    for (const part of parseOpenTargetArg(arg) ?? []) {
      if (part.type === 'match') {
        globs.add(part.glob)
      }
    }
  }
  return [...globs]
}

function globToRegExp(glob: string): RegExp {
  const source = [...glob]
    .map(char => {
      if (char === '*') {
        return '.*'
      }
      if (char === '?') {
        return '.'
      }
      return char.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    })
    .join('')
  return new RegExp(`^${source}$`, 'is')
}

function compareNames(left: string, right: string): number {
  const lowerLeft = left.toLowerCase()
  const lowerRight = right.toLowerCase()
  if (lowerLeft !== lowerRight) {
    return lowerLeft < lowerRight ? -1 : 1
  }
  return left < right ? -1 : left > right ? 1 : 0
}

/** The first matching name in case-insensitive name order, or null. Case is ignored when matching. */
export function matchOpenTargetGlob(names: readonly string[], glob: string): string | null {
  const pattern = globToRegExp(glob)
  const matches = names.filter(name => pattern.test(name)).sort(compareNames)
  return matches[0] ?? null
}

export type ExpandedOpenTargetArgs =
  | { ok: true; args: string[] }
  | { ok: false; reason: 'no_match' }

export interface OpenTargetExpansionContext {
  path: string
  projectRoot: string
  /** The absolute path of the first entry of `path` that matches the glob, or null. */
  matchPath: (glob: string) => string | null
}

/** Every argument becomes exactly one element; inserted values are never scanned again. */
export function expandOpenTargetArgs(
  args: readonly string[],
  context: OpenTargetExpansionContext,
): ExpandedOpenTargetArgs {
  const effective = args.length === 0 ? ['{path}'] : args
  const expanded: string[] = []

  for (const arg of effective) {
    const parts = parseOpenTargetArg(arg)
    if (!parts) {
      // Validation rejects these at save time; a stored entry that slipped through never runs.
      return { ok: false, reason: 'no_match' }
    }

    let value = ''
    for (const part of parts) {
      if (part.type === 'text') {
        value += part.value
      } else if (part.type === 'path') {
        value += context.path
      } else if (part.type === 'projectRoot') {
        value += context.projectRoot
      } else {
        const matched = context.matchPath(part.glob)
        if (matched === null) {
          return { ok: false, reason: 'no_match' }
        }
        value += matched
      }
    }
    expanded.push(value)
  }

  return { ok: true, args: expanded }
}

type CreateId = () => string

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validateText(
  value: unknown,
  field: 'name' | 'program',
  maxLength: number,
  index: number,
  errors: OpenTargetFieldError[],
): string | null {
  const text = typeof value === 'string' ? value.trim() : ''
  if (text.length === 0) {
    errors.push({ index, field, reason: 'required' })
    return null
  }
  if (CONTROL_CHARACTERS.test(text)) {
    errors.push({ index, field, reason: 'invalid_characters' })
    return null
  }
  if (text.length > maxLength) {
    errors.push({ index, field, reason: 'too_long' })
    return null
  }
  return text
}

function validateArgs(
  value: unknown,
  index: number,
  errors: OpenTargetFieldError[],
): string[] | null {
  if (!Array.isArray(value)) {
    errors.push({ index, field: 'args', reason: 'not_an_object' })
    return null
  }
  if (value.length > OPEN_TARGET_LIMITS.maxArgs) {
    errors.push({ index, field: 'args', reason: 'too_many' })
    return null
  }

  let valid = true
  value.forEach((arg, position) => {
    const line = position + 1
    if (typeof arg !== 'string') {
      errors.push({ index, field: 'args', reason: 'invalid_characters', line })
      valid = false
    } else if (arg.length > OPEN_TARGET_LIMITS.maxArgLength) {
      errors.push({ index, field: 'args', reason: 'too_long', line })
      valid = false
    } else if (CONTROL_CHARACTERS.test(arg)) {
      errors.push({ index, field: 'args', reason: 'invalid_characters', line })
      valid = false
    } else if (parseOpenTargetArg(arg) === null) {
      errors.push({ index, field: 'args', reason: 'invalid_placeholder', line })
      valid = false
    }
  })

  return valid ? (value as string[]) : null
}

function validateEntry(
  entry: unknown,
  index: number,
  errors: OpenTargetFieldError[],
): (Omit<OpenTarget, 'id'> & { id: unknown }) | null {
  if (!isRecord(entry)) {
    errors.push({ index, field: 'targets', reason: 'not_an_object' })
    return null
  }

  const before = errors.length
  const name = validateText(entry.name, 'name', OPEN_TARGET_LIMITS.maxName, index, errors)
  const program = validateText(
    entry.program,
    'program',
    OPEN_TARGET_LIMITS.maxProgram,
    index,
    errors,
  )
  const args = validateArgs(entry.args ?? [], index, errors)

  if (errors.length > before || name === null || program === null || args === null) {
    return null
  }

  return { id: entry.id, name, program, args, enabled: entry.enabled !== false }
}

function assignIds(
  entries: ReadonlyArray<Omit<OpenTarget, 'id'> & { id: unknown }>,
  createId: CreateId,
): OpenTarget[] {
  const seen = new Set<string>()
  return entries.map(entry => {
    let id = typeof entry.id === 'string' && TARGET_ID_PATTERN.test(entry.id) ? entry.id : ''
    if (id === '' || seen.has(id)) {
      id = createId()
    }
    seen.add(id)
    return { ...entry, id }
  })
}

/** Write path: every entry must be valid; the first problems come back as field errors. */
export function validateOpenTargets(
  input: unknown,
  createId: CreateId = () => crypto.randomUUID(),
): { ok: true; targets: OpenTarget[] } | { ok: false; errors: OpenTargetFieldError[] } {
  if (!Array.isArray(input)) {
    return { ok: false, errors: [{ index: -1, field: 'targets', reason: 'not_an_object' }] }
  }
  if (input.length > OPEN_TARGET_LIMITS.maxTargets) {
    return { ok: false, errors: [{ index: -1, field: 'targets', reason: 'too_many' }] }
  }

  const errors: OpenTargetFieldError[] = []
  const entries = input.map((entry, index) => validateEntry(entry, index, errors))
  if (errors.length > 0) {
    return { ok: false, errors }
  }

  return {
    ok: true,
    targets: assignIds(
      entries.filter((entry): entry is NonNullable<typeof entry> => entry !== null),
      createId,
    ),
  }
}

/** Read path: an invalid entry is dropped, never run; a wrong version or shape is an empty list. */
export function normalizeStoredOpenTargets(
  input: unknown,
  createId: CreateId = () => crypto.randomUUID(),
): OpenTarget[] {
  if (
    !isRecord(input) ||
    input.version !== OPEN_TARGET_STORE_VERSION ||
    !Array.isArray(input.targets)
  ) {
    return []
  }

  const valid = input.targets
    .slice(0, OPEN_TARGET_LIMITS.maxTargets)
    .map(entry => validateEntry(entry, 0, []))
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)

  return assignIds(valid, createId)
}

/** True when the stored document has the shape of a store file (entries may still be dropped). */
export function isOpenTargetStoreDocument(input: unknown): boolean {
  return (
    isRecord(input) && input.version === OPEN_TARGET_STORE_VERSION && Array.isArray(input.targets)
  )
}
