import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  getSetting,
  setSettings,
  type SettingsStateStore,
} from '../../../src/contexts/settings/application/settingsControl'
import { normalizeAgentSettings } from '../../../src/contexts/settings/domain/agentSettings'

/**
 * The settings object OpenCove 0.7.0 stored for a person who had changed several settings, two of
 * them (`taskTitleProvider`, `taskTitleModel`) with the CLI. Later versions no longer have those two.
 */
const STORED: Record<string, unknown> = JSON.parse(
  readFileSync(join(__dirname, '../../fixtures/settings/stored-by-0.7.0.json'), 'utf8'),
)
const REMOVED = ['taskTitleProvider', 'taskTitleModel']
const KEPT = Object.fromEntries(Object.entries(STORED).filter(([key]) => !REMOVED.includes(key)))

/** Compares only the keys 0.7.0 knew, so that a setting added later does not fail this file. */
function expectKept(settings: unknown, expected: Record<string, unknown>): void {
  const actual = settings as Record<string, unknown>
  expect(Object.fromEntries(Object.keys(STORED).map(key => [key, actual[key]]))).toEqual(expected)
  expect(REMOVED.filter(key => key in actual)).toEqual([])
}

function storeWith(settings: unknown) {
  let state: unknown = { formatVersion: 1, activeWorkspaceId: null, workspaces: [], settings }
  const store: SettingsStateStore = {
    readAppStateRevision: async () => 1,
    readAppState: async () => structuredClone(state),
    writeAppState: async next => {
      state = structuredClone(next)
      return { ok: true, revision: 2 }
    },
  }
  return { store, settings: () => (state as { settings: unknown }).settings }
}

it('loads every other setting of a record that holds the removed title settings', () => {
  expect(REMOVED.map(key => STORED[key])).toEqual(['codex', 'small'])
  expectKept(normalizeAgentSettings(STORED), KEPT)
})

it('stores the rest unchanged with the next change', async () => {
  const { store, settings } = storeWith(STORED)
  await setSettings(store, { kind: 'person' }, { key: 'terminalFontSize', value: 14 })
  expectKept(settings(), { ...KEPT, terminalFontSize: 14 })
})

it.each(REMOVED)('answers %s as an unknown setting', async key => {
  const { store, settings } = storeWith(STORED)
  const unknown = { code: 'common.invalid_input', details: { reason: 'unknown_setting' } }
  await expect(getSetting(store, { kind: 'person' }, key)).rejects.toMatchObject(unknown)
  await expect(
    setSettings(store, { kind: 'person' }, { key, value: 'codex' }),
  ).rejects.toMatchObject(unknown)
  expect(settings()).toEqual(STORED)
})
