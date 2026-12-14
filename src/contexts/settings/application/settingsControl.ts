import type { AppErrorDescriptor } from '../../../shared/contracts/dto'
import { createAppError } from '../../../shared/errors/appError'
import { AGENT_WORKER_ACCESS_PLACE } from '../../../shared/errors/grantTargetRefusal'
import { normalizeAgentSettings } from '../domain/agentSettings'
import type { AgentSettings } from '../domain/agentSettings.types'
import { areNormalizedSettingsValuesEqual, isRecord } from '../domain/settingsNormalization'
import { SETTINGS_REGISTRY, type SettingKey } from '../domain/settingsRegistry'
import {
  SETTING_EFFECT_NOTE,
  SETTING_SECTION_PAGE,
  SETTING_SECTIONS,
  type SettingDescriptor,
  type SettingEffect,
  type SettingSection,
} from '../domain/settingsRegistry.types'
import { rankSettings } from './settingsControlSearch'
import {
  COLLABORATOR_SETTINGS_NOTICE,
  allowedSettingValues,
  describeSettingType,
  readSettingPath,
  redactSettingValue,
  resolveSettingPath,
  settingAgentAccess,
  settingPathText,
  settingValueArgument,
  writeSettingPath,
  type SettingAgentAccess,
  type SettingPath,
  type SettingsCaller,
} from './settingsControlValues'

/** The slice of the Worker persistence store the settings owner needs. */
export interface SettingsStateStore {
  readAppStateRevision: () => Promise<number>
  readAppState: () => Promise<unknown | null>
  writeAppState: (
    state: unknown,
    options: { expectedRevision: number },
  ) => Promise<
    { ok: true; revision?: number } | { ok: false; error: AppErrorDescriptor; reason?: string }
  >
}

/** Everything about one key, as `settings get` returns it. */
export type SettingView = {
  key: string
  title: string
  section: SettingSection
  /** Where a person finds the control. */
  page: string
  type: string
  /** The allowed values in words. */
  allowed: string
  value: unknown
  default: unknown
  changed: boolean
  effect: SettingEffect
  effectNote?: string
  sensitivity: SettingDescriptor['sensitivity']
  access: SettingAgentAccess
  aliases: readonly string[]
  notice?: string
}

/** One `settings list` row: enough to find a key and see its value; `get` has the rest. */
export type SettingListRow = Pick<SettingView, 'key' | 'title' | 'section' | 'value' | 'access'> & {
  changed?: true
}

export type SettingChangeResult = {
  key: string
  changed: boolean
  value: unknown
  previous: unknown
  effect: SettingEffect
  effectNote?: string
}

export type SettingsWriteResult = SettingChangeResult & {
  revision: number
  /** Other keys OpenCove adjusted to stay consistent, such as the agent menu order. */
  alsoChanged: { key: string; value: unknown; previous: unknown }[]
  warnings: string[]
  /** One sentence per warning, for the person. */
  notes?: string[]
  dryRun?: true
}

export type SettingsBatchResult = {
  changed: boolean
  revision: number
  results: SettingChangeResult[]
  alsoChanged: SettingsWriteResult['alsoChanged']
  warnings: string[]
  notes?: string[]
  dryRun?: true
}

/** Why OpenCove adjusted a key the caller did not name. */
const ADJUSTED_REASON: Partial<Record<SettingKey, string>> = {
  agentProviderOrder: 'the default agent is always first in the agent menu order',
  updatePolicy: 'the release channel limits which update behaviors are allowed',
}

function adjustedNotes(alsoChanged: { key: string }[], touched: string[]): string[] {
  return alsoChanged.map(
    ({ key }) =>
      `${key} changed too: ${ADJUSTED_REASON[key as SettingKey] ?? `OpenCove keeps it consistent with ${touched.join(', ')}`}.`,
  )
}

const hasValue = (value: unknown) =>
  typeof value === 'string' ? value.trim() !== '' : value !== null && value !== undefined

/**
 * One sentence per entry this change left unused, from each key's `usedWhen` declaration: a value
 * set while its entry is off, or an entry turned on while its value is empty.
 */
function unusedNotes(
  planned: PlannedChange[],
  current: Record<string, unknown>,
  next: Record<string, unknown>,
): string[] {
  const wrote = (key: string, entry: string, test: (value: unknown) => boolean) => {
    const before = (current[key] as Record<string, unknown> | undefined)?.[entry]
    const after = (next[key] as Record<string, unknown> | undefined)?.[entry]
    return (
      planned.some(({ path }) => path.key === key && (path.entry ?? entry) === entry) &&
      !areNormalizedSettingsValuesEqual(before, after) &&
      test(after)
    )
  }
  return (Object.values(SETTINGS_REGISTRY) as SettingDescriptor[]).flatMap(descriptor => {
    const { usedWhen, type } = descriptor
    if (!usedWhen || type.kind !== 'map' || !type.keys) {
      return []
    }
    return type.keys.flatMap(entry => {
      const value = (next[descriptor.key] as Record<string, unknown>)[entry]
      const enabled = (next[usedWhen.key] as Record<string, unknown>)[entry] === true
      const otherwise = usedWhen.otherwise.replaceAll('<entry>', entry)
      if (!enabled && wrote(descriptor.key, entry, hasValue)) {
        return [`${usedWhen.key}.${entry} is false: ${otherwise} until it is true.`]
      }
      if (!hasValue(value) && wrote(usedWhen.key, entry, after => after === true)) {
        return [`${descriptor.key}.${entry} is empty: ${otherwise} until it is set.`]
      }
      return []
    })
  })
}

function effectFields(effect: SettingEffect) {
  return effect === 'live' ? { effect } : { effect, effectNote: SETTING_EFFECT_NOTE[effect] }
}

/** One sentence when the caller cannot write: a collaborator grant. */
function callerNotice(caller: SettingsCaller): { notice?: string } {
  return caller.kind === 'grant' && caller.level === 'collaborator'
    ? { notice: COLLABORATOR_SETTINGS_NOTICE }
    : {}
}

const MAX_ATTEMPTS = 3

/** Retry only a definite CAS rejection; any other write failure is reported, never replayed. */
function isRevisionConflict(error: AppErrorDescriptor): boolean {
  return (
    error.code === 'persistence.invalid_state' &&
    /^App state revision conflict(?:\s|\(|$)/.test(error.debugMessage ?? '')
  )
}

async function readSettingsSnapshot(store: SettingsStateStore) {
  const revision = await store.readAppStateRevision()
  const raw = await store.readAppState()
  const state: Record<string, unknown> = isRecord(raw)
    ? raw
    : { formatVersion: 1, activeWorkspaceId: null, workspaces: [], settings: {} }
  return { revision, state, settings: normalizeAgentSettings(state.settings) }
}

function view(
  descriptor: SettingDescriptor,
  settings: AgentSettings,
  caller: SettingsCaller,
): SettingView {
  const value = settings[descriptor.key as SettingKey]
  const access = settingAgentAccess(caller)
  const notice = callerNotice(caller)
  return {
    key: descriptor.key,
    title: descriptor.title,
    section: descriptor.section,
    page: SETTING_SECTION_PAGE[descriptor.section],
    type: describeSettingType(descriptor.type),
    allowed: allowedSettingValues({ key: descriptor.key as SettingKey, entry: null, descriptor }),
    value: redactSettingValue(descriptor, caller, value),
    default: redactSettingValue(descriptor, caller, descriptor.default),
    changed: !areNormalizedSettingsValuesEqual(value, descriptor.default),
    ...effectFields(descriptor.effect),
    sensitivity: descriptor.sensitivity,
    access,
    aliases: descriptor.aliases ?? [],
    ...(access === 'write' ? {} : notice),
  }
}

function listRow(row: SettingView): SettingListRow {
  return {
    key: row.key,
    title: row.title,
    section: row.section,
    value: row.value,
    access: row.access,
    ...(row.changed ? { changed: true as const } : {}),
  }
}

/**
 * Rows are compact (key, title, section, value, access, changed when it differs from the default)
 * unless `detail` asks for every field; a collaborator grant also gets one `notice` sentence.
 */
export async function listSettings(
  store: SettingsStateStore,
  caller: SettingsCaller,
  filter: { search?: string; section?: string; changedOnly?: boolean; detail?: boolean },
) {
  if (filter.section && !(SETTING_SECTIONS as readonly string[]).includes(filter.section)) {
    throw createAppError('common.invalid_input', {
      debugMessage: `Unknown settings section "${filter.section}". Sections: ${SETTING_SECTIONS.join(', ')}.`,
      details: { reason: 'unknown_setting_section', values: SETTING_SECTIONS },
    })
  }
  const { revision, settings } = await readSettingsSnapshot(store)
  const inSection = (Object.values(SETTINGS_REGISTRY) as SettingDescriptor[]).filter(
    descriptor => !filter.section || descriptor.section === filter.section,
  )
  const views = (filter.search ? rankSettings(inSection, filter.search) : inSection)
    .map(descriptor => view(descriptor, settings, caller))
    .filter(row => !filter.changedOnly || row.changed)
  const rows = filter.detail ? views.map(({ notice: _notice, ...row }) => row) : views.map(listRow)
  return { revision, total: rows.length, settings: rows, ...callerNotice(caller) }
}

export async function getSetting(store: SettingsStateStore, caller: SettingsCaller, key: string) {
  const path = resolveSettingPath(key)
  const { revision, settings } = await readSettingsSnapshot(store)
  const row = view(path.descriptor, settings, caller)
  if (path.entry === null) {
    return { ...row, revision }
  }
  const value = readSettingPath(settings as unknown as Record<string, unknown>, path)
  const fallback = (path.descriptor.default as Record<string, unknown>)[path.entry]
  return {
    ...row,
    key: settingPathText(path),
    allowed: allowedSettingValues(path),
    value: redactSettingValue(path.descriptor, caller, value),
    default: redactSettingValue(path.descriptor, caller, fallback),
    changed: !areNormalizedSettingsValuesEqual(value, fallback),
    revision,
  }
}

type PlannedChange = { path: SettingPath; value: unknown; reset: boolean }

function refuseNormalizedValue(change: PlannedChange, stored: unknown): never {
  const { path } = change
  const text = settingPathText(path)
  const secret = path.descriptor.humanRead === 'secret'
  // What normalization keeps is canonical, so it is always a value the caller can set as written.
  const example = `opencove settings set ${text} ${settingValueArgument(stored)}`
  throw createAppError('common.invalid_input', {
    debugMessage: `Invalid value for ${text}${secret ? '' : `: ${JSON.stringify(change.value)}`}. Allowed: ${allowedSettingValues(path)}.${secret ? '' : ` OpenCove would store ${JSON.stringify(stored)} instead.`} Nothing was changed.`,
    details: {
      reason: 'setting_value_not_canonical',
      key: text,
      allowed: allowedSettingValues(path),
      ...(path.descriptor.type.kind === 'enum' && path.entry === null
        ? { values: path.descriptor.type.values }
        : {}),
      next: [...(secret || example.length > 200 ? [] : [example]), `opencove settings get ${text}`],
    },
  })
}

/**
 * A write chooses among the values the setting lists. Normalization may keep more for a value
 * saved long ago (a default provider that no longer starts): that one still reads, and is not
 * chosen again.
 */
function refuseUnlistedValue(change: PlannedChange): void {
  const { path } = change
  const { type } = path.descriptor
  if (
    change.reset ||
    path.entry !== null ||
    type.kind !== 'enum' ||
    typeof change.value !== 'string' ||
    type.values.includes(change.value)
  ) {
    return
  }
  const text = settingPathText(path)
  throw createAppError('common.invalid_input', {
    debugMessage: `Invalid value for ${text}: ${JSON.stringify(change.value)}. Allowed: ${allowedSettingValues(path)}. Nothing was changed.`,
    details: {
      reason: 'setting_value_not_allowed',
      key: text,
      allowed: allowedSettingValues(path),
      values: type.values,
      next: [`opencove settings get ${text}`],
    },
  })
}

function planChanges(
  input: { changes: { key: string; value?: unknown }[] },
  reset: boolean,
): PlannedChange[] {
  const planned = input.changes.map(change => ({
    path: resolveSettingPath(change.key),
    value: change.value,
    reset,
  }))
  const seen = new Set<string>()
  for (const { path } of planned) {
    const overlap = [...seen].find(
      other =>
        other === path.key ||
        other === settingPathText(path) ||
        other.startsWith(`${path.key}.`) ||
        settingPathText(path).startsWith(`${other}.`),
    )
    if (overlap) {
      throw createAppError('common.invalid_input', {
        debugMessage: `${settingPathText(path)} appears more than once in one change. Nothing was changed.`,
        details: { reason: 'duplicate_setting', key: settingPathText(path) },
      })
    }
    seen.add(settingPathText(path))
  }
  return planned
}

function defaultFor(path: SettingPath): unknown {
  const fallback = path.descriptor.default
  return path.entry === null ? fallback : (fallback as Record<string, unknown>)[path.entry]
}

/**
 * An agent may give up managing the Worker; only a person hands it back. Decided on what would be
 * stored, so a reset to the default is refused like a write of `true`.
 */
function refuseWorkerAccessFromGrant(
  caller: SettingsCaller,
  current: Record<string, unknown>,
  next: Record<string, unknown>,
): void {
  if (caller.kind !== 'grant' || current.agentWorkerAccess === true || !next.agentWorkerAccess) {
    return
  }
  throw createAppError('common.forbidden', {
    details: {
      reason: 'field_denied',
      key: 'agentWorkerAccess',
      requires: 'person',
      message: `agentWorkerAccess is off, and only a person turns it on: ${AGENT_WORKER_ACCESS_PLACE}. Nothing was changed.`,
    },
  })
}

async function commitChanges(
  store: SettingsStateStore,
  caller: SettingsCaller,
  planned: PlannedChange[],
  dryRun = false,
): Promise<SettingsBatchResult> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    // eslint-disable-next-line no-await-in-loop -- Each attempt re-reads the revisioned state.
    const snapshot = await readSettingsSnapshot(store)
    const current = snapshot.settings as unknown as Record<string, unknown>
    const candidate: Record<string, unknown> = { ...current }
    for (const change of planned) {
      writeSettingPath(
        candidate,
        change.path,
        change.reset ? defaultFor(change.path) : change.value,
      )
    }
    // The complete normalized object is always written: a saved object missing agentFullAccess
    // would resolve to full access on the next read.
    const next = normalizeAgentSettings(candidate)
    const nextRecord = next as unknown as Record<string, unknown>
    refuseWorkerAccessFromGrant(caller, current, nextRecord)
    const results = planned.map(change => {
      refuseUnlistedValue(change)
      const value = readSettingPath(nextRecord, change.path)
      if (!change.reset && !areNormalizedSettingsValuesEqual(value, change.value)) {
        refuseNormalizedValue(change, value)
      }
      const previous = readSettingPath(current, change.path)
      return {
        key: settingPathText(change.path),
        changed: !areNormalizedSettingsValuesEqual(value, previous),
        value: redactSettingValue(change.path.descriptor, caller, value),
        previous: redactSettingValue(change.path.descriptor, caller, previous),
        ...effectFields(change.path.descriptor.effect),
      }
    })
    const touched = new Set(planned.map(change => change.path.key))
    const adjusted = (Object.keys(SETTINGS_REGISTRY) as SettingKey[]).filter(
      key => !touched.has(key) && !areNormalizedSettingsValuesEqual(nextRecord[key], current[key]),
    )
    const alsoChanged = adjusted.map(key => ({
      key,
      value: redactSettingValue(SETTINGS_REGISTRY[key], caller, nextRecord[key]),
      previous: redactSettingValue(SETTINGS_REGISTRY[key], caller, current[key]),
    }))
    const unused = unusedNotes(planned, current, nextRecord)
    const warnings = [
      ...(alsoChanged.length ? ['related_settings_adjusted'] : []),
      ...(unused.length ? ['related_setting_not_in_use'] : []),
    ]
    const notes = [...adjustedNotes(alsoChanged, [...touched]), ...unused]
    const report = { results, alsoChanged, warnings, ...(notes.length ? { notes } : {}) }
    const changed = results.some(result => result.changed) || alsoChanged.length > 0
    if (dryRun) {
      // Validated and reported exactly as a write would be; nothing is stored.
      return { changed, revision: snapshot.revision, ...report, dryRun: true }
    }
    if (!changed) {
      return { changed: false, revision: snapshot.revision, ...report }
    }
    // eslint-disable-next-line no-await-in-loop -- The CAS write belongs to this attempt.
    const saved = await store.writeAppState(
      { ...snapshot.state, settings: next },
      { expectedRevision: snapshot.revision },
    )
    if (saved.ok) {
      const revision =
        // eslint-disable-next-line no-await-in-loop -- Preserve the store revision fallback.
        saved.revision ?? (await store.readAppStateRevision())
      return { changed: true, revision, ...report }
    }
    if (!isRevisionConflict(saved.error) || attempt === MAX_ATTEMPTS - 1) {
      throw createAppError(saved.error)
    }
  }
  throw new Error('Settings persistence attempts exhausted.')
}

function single(result: SettingsBatchResult): SettingsWriteResult {
  const { results, ...rest } = result
  return { ...results[0], ...rest }
}

export type SetSettingsInput =
  | { key: string; value: unknown; dryRun?: boolean }
  | { changes: { key: string; value: unknown }[]; dryRun?: boolean }

export async function setSettings(
  store: SettingsStateStore,
  caller: SettingsCaller,
  input: SetSettingsInput,
): Promise<SettingsWriteResult | SettingsBatchResult> {
  const dryRun = input.dryRun === true
  if ('changes' in input) {
    return commitChanges(store, caller, planChanges(input, false), dryRun)
  }
  const change = { key: input.key, value: input.value }
  return single(
    await commitChanges(store, caller, planChanges({ changes: [change] }, false), dryRun),
  )
}

export async function resetSetting(
  store: SettingsStateStore,
  caller: SettingsCaller,
  key: string,
): Promise<SettingsWriteResult> {
  return single(await commitChanges(store, caller, planChanges({ changes: [{ key }] }, true)))
}
