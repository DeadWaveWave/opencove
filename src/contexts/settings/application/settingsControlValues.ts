import { createAppError } from '../../../shared/errors/appError'
import { SETTINGS_REGISTRY, isSettingKey, type SettingKey } from '../domain/settingsRegistry'
import {
  SETTING_SECTION_PAGE,
  settingReadClass,
  type SettingDescriptor,
  type SettingValueType,
} from '../domain/settingsRegistry.types'

/** Who is asking. Grant callers never see secrets; collaborators never see private content. */
export type SettingsCaller =
  | { kind: 'person' }
  | { kind: 'grant'; level: 'collaborator' | 'operator' }

/** What the caller may do: change it, only read it, or ask a person (human-only keys). */
export type SettingAgentAccess = 'write' | 'read' | 'person'

/** A key, or one declared entry of a map/object key (`customModelByProvider.codex`). */
export type SettingPath = { key: SettingKey; entry: string | null; descriptor: SettingDescriptor }

export function settingPathText(path: Pick<SettingPath, 'key' | 'entry'>): string {
  return path.entry === null ? path.key : `${path.key}.${path.entry}`
}

export function readSettingPath(settings: Record<string, unknown>, path: SettingPath): unknown {
  const value = settings[path.key]
  return path.entry === null ? value : (value as Record<string, unknown> | null)?.[path.entry]
}

export function writeSettingPath(
  settings: Record<string, unknown>,
  path: SettingPath,
  value: unknown,
): void {
  settings[path.key] =
    path.entry === null
      ? value
      : { ...(settings[path.key] as Record<string, unknown>), [path.entry]: value }
}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const old = row[j]
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + Number(a[i - 1] !== b[j - 1]))
      previous = old
    }
  }
  return row[b.length]
}

/** Diagnostics only: the nearest keys by spelling or a shared word, never used to resolve. */
export function suggestSettingKeys(text: string): string[] {
  const needle = text.toLowerCase()
  const head = needle.split('.')[0]
  return (Object.keys(SETTINGS_REGISTRY) as SettingKey[])
    .map(key => {
      const lower = key.toLowerCase()
      const distance = editDistance(head, lower)
      const related = head.length >= 3 && (lower.includes(head) || head.includes(lower))
      return { key, rank: related ? Math.min(distance, 3) : distance }
    })
    .filter(({ key, rank }) => rank <= Math.max(3, Math.floor(key.length / 3)))
    .sort((a, b) => a.rank - b.rank || a.key.localeCompare(b.key))
    .slice(0, 5)
    .map(({ key }) => key)
}

/** A value as one shell word of a command the caller can run as written. */
export function commandWord(text: string): string {
  return /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`
}

/** `<value>` of `opencove settings set <key> <value>`; JSON values go through --json. */
export function settingValueArgument(value: unknown): string {
  if (typeof value === 'string') {
    return value.startsWith('-') ? `--value ${commandWord(value)}` : commandWord(value)
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  return `--json ${commandWord(JSON.stringify(value))}`
}

function searchWord(text: string): string {
  const words = text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(word => word.length >= 3)
  return (words.sort((a, b) => b.length - a.length)[0] ?? text).toLowerCase()
}

export function resolveSettingPath(text: string): SettingPath {
  if (isSettingKey(text)) {
    return { key: text, entry: null, descriptor: SETTINGS_REGISTRY[text] }
  }
  const dot = text.indexOf('.')
  const head = dot > 0 ? text.slice(0, dot) : text
  const entry = dot > 0 ? text.slice(dot + 1) : ''
  if (isSettingKey(head)) {
    const descriptor: SettingDescriptor = SETTINGS_REGISTRY[head]
    const type = descriptor.type
    const entries = type.kind === 'map' || type.kind === 'object' ? type.keys : undefined
    if (entries?.includes(entry)) {
      return { key: head, entry, descriptor }
    }
    throw createAppError('common.invalid_input', {
      debugMessage: entries
        ? `Setting ${head} has no entry "${entry}". Entries: ${entries.join(', ')}. Nothing was changed.`
        : `Setting ${head} is changed as a whole value; it has no addressable entries. Nothing was changed.`,
      details: {
        reason: 'unknown_setting_entry',
        key: head,
        ...(entries ? { entries } : {}),
        next: [`opencove settings get ${head}`],
      },
    })
  }
  const candidates = suggestSettingKeys(text)
  throw createAppError('common.invalid_input', {
    debugMessage: `Unknown setting "${text}".${candidates.length ? ` Did you mean: ${candidates.join(', ')}?` : ''} Nothing was changed.`,
    details: {
      reason: 'unknown_setting',
      key: text,
      candidates,
      next: [
        ...(candidates.length ? [`opencove settings get ${candidates[0]}`] : []),
        `opencove settings list ${commandWord(searchWord(text))}`,
      ],
    },
  })
}

export function describeSettingType(type: SettingValueType): string {
  switch (type.kind) {
    case 'enum':
      return `enum(${type.values.join('|')})`
    case 'number':
      return `number(${type.min}..${type.max}${type.step ? `, step ${type.step}` : ''})`
    case 'string': {
      const forms = [...(type.choices ?? []), ...(type.pattern ? [type.pattern] : [])]
      return `string${forms.length ? `(${forms.join('|')})` : ''}${type.nullable ? '|null' : ''}`
    }
    case 'map':
    case 'object':
      return type.keys ? `${type.kind}(${type.keys.join('|')})` : type.kind
    default:
      return type.kind
  }
}

/** The allowed values in words, for a refusal; never includes a stored value. */
export function allowedSettingValues(path: SettingPath): string {
  const type = path.descriptor.type
  if (path.entry !== null) {
    return `a value of the same shape as the ${path.entry} entry of ${path.key}`
  }
  switch (type.kind) {
    case 'boolean':
      return 'true or false'
    case 'enum':
      return `one of ${type.values.join(', ')}`
    case 'number':
      return `a number from ${type.min} to ${type.max}${type.step ? ` in steps of ${type.step}` : ''}`
    case 'string': {
      const forms = type.choices
        ? `one of ${type.choices.join(', ')}${type.pattern ? `, or ${type.pattern}` : ''}`
        : 'text without surrounding whitespace'
      return `${forms}${type.nullable ? ', or null to clear it' : ''}`
    }
    case 'list':
      return 'a JSON array in canonical form (no duplicates, no blank entries)'
    default:
      return `a JSON ${type.kind} in canonical form`
  }
}

export function settingAgentAccess(
  descriptor: SettingDescriptor,
  caller: SettingsCaller,
): SettingAgentAccess {
  if (caller.kind === 'person') {
    return 'write'
  }
  if (descriptor.sensitivity === 'human') {
    return 'person'
  }
  return caller.level === 'collaborator' ? 'read' : 'write'
}

/** Why a session grant reads but cannot write settings, and where a person changes that. */
export const COLLABORATOR_SETTINGS_NOTICE = `Agent control is collaborator: settings are read-only for agents. A person can switch it in ${SETTING_SECTION_PAGE.agent} → Permissions → Agent control.`

/** Where a person changes a human-only key, as one sentence. */
export function humanOnlyNotice(descriptor: SettingDescriptor): string {
  return descriptor.section === 'internal'
    ? `Only a person can change this, in the OpenCove app where "${descriptor.title}" is shown.`
    : `Only a person can change this, in ${SETTING_SECTION_PAGE[descriptor.section]} → ${descriptor.title}.`
}

function isSet(value: unknown): boolean {
  if (value === null || value === undefined || value === '' || value === false) {
    return false
  }
  if (Array.isArray(value)) {
    return value.length > 0
  }
  if (typeof value === 'object') {
    return Object.values(value).some(isSet)
  }
  return true
}

/** The value a caller may see: secrets become `{set}`, private content `{redacted}` for collaborators. */
export function redactSettingValue(
  descriptor: SettingDescriptor,
  caller: SettingsCaller,
  value: unknown,
): unknown {
  if (caller.kind === 'person') {
    return value
  }
  const readClass = settingReadClass(descriptor)
  if (readClass === 'secret') {
    return { set: isSet(value) }
  }
  if (readClass === 'private' && caller.level === 'collaborator') {
    return { redacted: 'private' }
  }
  return value
}

export function humanOnlyRefusal(path: SettingPath): Error {
  const page = SETTING_SECTION_PAGE[path.descriptor.section]
  const text = settingPathText(path)
  // Keys without a Settings control are edited where they are used (task editor, role editor).
  const hint =
    path.descriptor.section === 'internal'
      ? `Ask the user to change "${path.descriptor.title}" in the OpenCove app.`
      : `Ask the user to change "${path.descriptor.title}" in ${page}.`
  const message = `Only a person can change ${text}. ${hint} Nothing was changed.`
  return createAppError('common.forbidden', {
    debugMessage: message,
    details: { reason: 'human_only_setting', message, key: path.key, page, hint },
  })
}
