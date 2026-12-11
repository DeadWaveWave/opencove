import type { AppErrorDescriptor } from '../../../shared/contracts/dto'
import { createAppError } from '../../../shared/errors/appError'
import { normalizeAgentSettings } from '../domain/agentSettings'
import type { AgentSettings } from '../domain/agentSettings.types'
import { areNormalizedSettingsValuesEqual, isRecord } from '../domain/settingsNormalization'
import { SETTINGS_REGISTRY, type SettingKey } from '../domain/settingsRegistry'
import {
  SETTING_SECTIONS,
  type SettingDescriptor,
  type SettingEffect,
  type SettingSection,
} from '../domain/settingsRegistry.types'
import {
  allowedSettingValues,
  describeSettingType,
  humanOnlyRefusal,
  readSettingPath,
  redactSettingValue,
  resolveSettingPath,
  settingAgentAccess,
  settingPathText,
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

export type SettingView = {
  key: string
  section: SettingSection
  title: string
  type: string
  value: unknown
  default: unknown
  changed: boolean
  sensitivity: SettingDescriptor['sensitivity']
  access: SettingAgentAccess
  effect: SettingEffect
}

export type SettingChangeResult = {
  key: string
  changed: boolean
  value: unknown
  previous: unknown
  effect: SettingEffect
}

export type SettingsWriteResult = SettingChangeResult & {
  revision: number
  /** Other keys OpenCove adjusted to stay consistent, such as the agent menu order. */
  alsoChanged: { key: string; value: unknown; previous: unknown }[]
  warnings: string[]
}

export type SettingsBatchResult = {
  changed: boolean
  revision: number
  results: SettingChangeResult[]
  alsoChanged: SettingsWriteResult['alsoChanged']
  warnings: string[]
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

function view(descriptor: SettingDescriptor, settings: AgentSettings, caller: SettingsCaller) {
  const value = settings[descriptor.key as SettingKey]
  return {
    key: descriptor.key,
    section: descriptor.section,
    title: descriptor.title,
    type: describeSettingType(descriptor.type),
    value: redactSettingValue(descriptor, caller, value),
    default: redactSettingValue(descriptor, caller, descriptor.default),
    changed: !areNormalizedSettingsValuesEqual(value, descriptor.default),
    sensitivity: descriptor.sensitivity,
    access: settingAgentAccess(descriptor, caller),
    effect: descriptor.effect,
  } satisfies SettingView
}

function matchesSearch(descriptor: SettingDescriptor, search: string): boolean {
  const haystack = [
    descriptor.key,
    descriptor.title,
    descriptor.section,
    ...(descriptor.aliases ?? []),
  ]
    .join(' ')
    .toLowerCase()
  return search
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every(word => haystack.includes(word))
}

export async function listSettings(
  store: SettingsStateStore,
  caller: SettingsCaller,
  filter: { search?: string; section?: string; changedOnly?: boolean },
) {
  if (filter.section && !(SETTING_SECTIONS as readonly string[]).includes(filter.section)) {
    throw createAppError('common.invalid_input', {
      debugMessage: `Unknown settings section "${filter.section}". Sections: ${SETTING_SECTIONS.join(', ')}.`,
      details: { reason: 'unknown_setting_section', values: SETTING_SECTIONS },
    })
  }
  const { revision, settings } = await readSettingsSnapshot(store)
  const rows = (Object.values(SETTINGS_REGISTRY) as SettingDescriptor[])
    .filter(descriptor => !filter.section || descriptor.section === filter.section)
    .filter(descriptor => !filter.search || matchesSearch(descriptor, filter.search))
    .map(descriptor => view(descriptor, settings, caller))
    .filter(row => !filter.changedOnly || row.changed)
  return { revision, total: rows.length, settings: rows }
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
  throw createAppError('common.invalid_input', {
    debugMessage: `Invalid value for ${text}${secret ? '' : `: ${JSON.stringify(change.value)}`}. Allowed: ${allowedSettingValues(path)}.${secret ? '' : ` OpenCove would store ${JSON.stringify(stored)} instead.`} Nothing was changed.`,
    details: {
      reason: 'setting_value_not_canonical',
      key: text,
      allowed: allowedSettingValues(path),
      ...(path.descriptor.type.kind === 'enum' && path.entry === null
        ? { values: path.descriptor.type.values }
        : {}),
      hint: `Run: opencove settings get ${text}`,
    },
  })
}

function planChanges(
  input: { changes: { key: string; value?: unknown }[] },
  caller: SettingsCaller,
  reset: boolean,
): PlannedChange[] {
  const planned = input.changes.map(change => ({
    path: resolveSettingPath(change.key),
    value: change.value,
    reset,
  }))
  const seen = new Set<string>()
  for (const { path } of planned) {
    // Authority is decided before any read-modify-write.
    if (caller.kind === 'grant' && path.descriptor.sensitivity === 'human') {
      throw humanOnlyRefusal(path)
    }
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

async function commitChanges(
  store: SettingsStateStore,
  caller: SettingsCaller,
  planned: PlannedChange[],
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
    const results = planned.map(change => {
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
        effect: change.path.descriptor.effect,
      }
    })
    const touched = new Set(planned.map(change => change.path.key))
    const adjusted = (Object.keys(SETTINGS_REGISTRY) as SettingKey[]).filter(
      key => !touched.has(key) && !areNormalizedSettingsValuesEqual(nextRecord[key], current[key]),
    )
    const humanAdjusted = adjusted.find(key => SETTINGS_REGISTRY[key].sensitivity === 'human')
    if (caller.kind === 'grant' && humanAdjusted) {
      throw humanOnlyRefusal(resolveSettingPath(humanAdjusted))
    }
    const alsoChanged = adjusted.map(key => ({
      key,
      value: redactSettingValue(SETTINGS_REGISTRY[key], caller, nextRecord[key]),
      previous: redactSettingValue(SETTINGS_REGISTRY[key], caller, current[key]),
    }))
    const warnings = alsoChanged.length ? ['related_settings_adjusted'] : []
    if (!results.some(result => result.changed) && alsoChanged.length === 0) {
      return { changed: false, revision: snapshot.revision, results, alsoChanged, warnings }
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
      return { changed: true, revision, results, alsoChanged, warnings }
    }
    if (!isRevisionConflict(saved.error) || attempt === MAX_ATTEMPTS - 1) {
      throw createAppError(saved.error)
    }
  }
  throw new Error('Settings persistence attempts exhausted.')
}

function single(result: SettingsBatchResult): SettingsWriteResult {
  const [only] = result.results
  return {
    ...only,
    changed: result.changed,
    revision: result.revision,
    alsoChanged: result.alsoChanged,
    warnings: result.warnings,
  }
}

export type SetSettingsInput =
  | { key: string; value: unknown }
  | { changes: { key: string; value: unknown }[] }

export async function setSettings(
  store: SettingsStateStore,
  caller: SettingsCaller,
  input: SetSettingsInput,
): Promise<SettingsWriteResult | SettingsBatchResult> {
  if ('changes' in input) {
    return commitChanges(store, caller, planChanges(input, caller, false))
  }
  return single(
    await commitChanges(store, caller, planChanges({ changes: [input] }, caller, false)),
  )
}

export async function resetSetting(
  store: SettingsStateStore,
  caller: SettingsCaller,
  key: string,
): Promise<SettingsWriteResult> {
  return single(
    await commitChanges(store, caller, planChanges({ changes: [{ key }] }, caller, true)),
  )
}
