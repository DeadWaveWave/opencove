import {
  managedClaudeResumeState,
  rejectedManagedClaudeAgents,
} from '../../support/managedClaudeResumePersistenceFixtures'
import { normalizePersistedAppStateForMerge } from '../../../src/shared/sync/normalizePersistedAppStateForMerge'
import { expect, it, vi } from 'vitest'
import { createBrowserPersistenceApi } from '@app/renderer/browser/browserOpenCoveApi.persistence'
import { invokeBrowserControlSurface } from '@app/renderer/browser/browserControlSurface'
import { DEFAULT_AGENT_SETTINGS } from '@contexts/settings/domain/agentSettings'
import { createAppError } from '@shared/errors/appError'

vi.mock('@app/renderer/browser/browserControlSurface', () => ({
  invokeBrowserControlSurface: vi.fn(),
}))

it.each(['persistence.invalid_state'] as const)(
  'refreshes and merges browser state after %s',
  async code => {
    const api = createBrowserPersistenceApi()
    const state = {
      formatVersion: 1,
      activeWorkspaceId: null,
      workspaces: [],
      settings: DEFAULT_AGENT_SETTINGS,
    }
    const latest = {
      ...state,
      settings: { ...state.settings, releaseNotesSeenVersion: 'external' },
    }
    const invoke = vi.mocked(invokeBrowserControlSurface)
    invoke.mockReset()
    invoke
      .mockResolvedValueOnce({ state, revision: 1 })
      .mockResolvedValueOnce({ state: latest, revision: 2 })
      .mockRejectedValueOnce(createAppError(code, { details: { reason: 'revisionConflict' } }))
      .mockResolvedValueOnce({ state: latest, revision: 2 })
    expect(await api.readAppState()).toMatchObject({ revision: 1 })
    await api.readAppState()
    expect(await api.writeAppState({ state, baseRevision: 1 })).toMatchObject({
      ok: true,
      merged: true,
      revision: 2,
    })
    expect(invoke.mock.calls.filter(([call]) => call.id === 'sync.writeState')).toEqual([
      [expect.objectContaining({ payload: expect.objectContaining({ baseRevision: 1 }) })],
    ])
  },
)

function conflictFixture() {
  const withVersion = (releaseNotesSeenVersion: string) => ({
    formatVersion: 1,
    activeWorkspaceId: null,
    workspaces: [],
    settings: { ...DEFAULT_AGENT_SETTINGS, releaseNotesSeenVersion },
  })
  const conflict = () =>
    createAppError('persistence.invalid_state', { details: { reason: 'revisionConflict' } })
  return { withVersion, conflict }
}

it('reports exhausted conflict retries as a typed conflict, not an I/O failure', async () => {
  const { withVersion, conflict } = conflictFixture()
  const invoke = vi.mocked(invokeBrowserControlSurface)
  invoke.mockReset()
  invoke
    .mockResolvedValueOnce({ state: withVersion('base'), revision: 1 })
    .mockRejectedValueOnce(conflict())
    .mockResolvedValueOnce({ state: withVersion('external-2'), revision: 2 })
    .mockRejectedValueOnce(conflict())
    .mockResolvedValueOnce({ state: withVersion('external-3'), revision: 3 })
    .mockRejectedValueOnce(conflict())
  const api = createBrowserPersistenceApi()
  await api.readAppState()
  const result = await api.writeAppState({ state: withVersion('local'), baseRevision: 1 })
  expect(result).toMatchObject({ ok: false, reason: 'conflict', outcome: 'rejected' })
  expect(invoke.mock.calls.filter(([call]) => call.id === 'sync.writeState')).toHaveLength(3)
})

it('normalizes a Settings value that is being typed and merges the save on a conflict', async () => {
  const { withVersion, conflict } = conflictFixture()
  const typed = withVersion('local')
  typed.settings = { ...typed.settings, terminalFontSize: 30, terminalFontFamily: 'Mono ' }
  const invoke = vi.mocked(invokeBrowserControlSurface)
  invoke.mockReset()
  invoke
    .mockResolvedValueOnce({ state: withVersion('base'), revision: 1 })
    .mockRejectedValueOnce(conflict())
    .mockResolvedValueOnce({ state: withVersion('base'), revision: 2 })
    .mockResolvedValueOnce({ revision: 3, corrected: false })
  const api = createBrowserPersistenceApi()
  await api.readAppState()
  expect(await api.writeAppState({ state: typed, baseRevision: 1 })).toMatchObject({
    ok: true,
    revision: 3,
    merged: true,
  })
  expect(invoke.mock.calls.at(-1)![0]).toMatchObject({
    payload: {
      baseRevision: 2,
      state: {
        settings: {
          releaseNotesSeenVersion: 'local',
          terminalFontSize: 22,
          terminalFontFamily: 'Mono',
        },
      },
    },
  })
})

it('does not ask for a refresh after an unconflicted save of a value that has a normal form', async () => {
  const { withVersion } = conflictFixture()
  const typed = withVersion('local')
  typed.settings = { ...typed.settings, terminalFontFamily: 'Mono ' }
  const invoke = vi.mocked(invokeBrowserControlSurface)
  invoke.mockReset()
  invoke
    .mockResolvedValueOnce({ state: withVersion('base'), revision: 1 })
    .mockResolvedValueOnce({ revision: 2, corrected: false })
  const api = createBrowserPersistenceApi()
  await api.readAppState()
  const result = await api.writeAppState({ state: typed, baseRevision: 1 })
  expect(result).toMatchObject({ ok: true, revision: 2 })
  expect(result.ok && result.merged).toBeUndefined()
})

it('still succeeds when the third attempt is accepted after two conflicts', async () => {
  const { withVersion, conflict } = conflictFixture()
  const invoke = vi.mocked(invokeBrowserControlSurface)
  invoke.mockReset()
  invoke
    .mockResolvedValueOnce({ state: withVersion('base'), revision: 1 })
    .mockRejectedValueOnce(conflict())
    .mockResolvedValueOnce({ state: withVersion('external-2'), revision: 2 })
    .mockRejectedValueOnce(conflict())
    .mockResolvedValueOnce({ state: withVersion('external-3'), revision: 3 })
    .mockResolvedValueOnce({ revision: 4 })
  const api = createBrowserPersistenceApi()
  await api.readAppState()
  expect(await api.writeAppState({ state: withVersion('local'), baseRevision: 1 })).toMatchObject({
    ok: true,
    revision: 4,
    merged: true,
  })
})

it.each(rejectedManagedClaudeAgents)(
  'preserves the complete browser rejection for $label',
  async ({ agent, field, rebasable }) => {
    const durable = managedClaudeResumeState()
    expect(normalizePersistedAppStateForMerge(durable, () => DEFAULT_AGENT_SETTINGS)).not.toBeNull()
    const candidate = structuredClone(durable)
    Object.assign(candidate.workspaces[0].nodes[0], { agent })
    expect(
      normalizePersistedAppStateForMerge(candidate, () => DEFAULT_AGENT_SETTINGS) !== null,
    ).toBe(rebasable)
    const rejection = {
      code: 'persistence.owned_node_identity_conflict' as const,
      details: { nodeId: 'agent', field, reason: 'incompatible' },
      debugMessage: 'The owned agent identity cannot be replaced by a snapshot.',
    }
    const invoke = vi.mocked(invokeBrowserControlSurface)
    invoke.mockReset().mockImplementation(async request => {
      if (request.id === 'sync.state') {
        return { revision: 2, state: durable }
      }
      throw createAppError(rejection)
    })
    const api = createBrowserPersistenceApi()
    await api.readAppState()
    expect(await api.writeAppState({ state: candidate, baseRevision: 2 })).toEqual({
      ok: false,
      reason: 'io',
      outcome: 'rejected',
      error: rejection,
    })
    const writes = invoke.mock.calls
      .map(([request]) => request)
      .filter(request => request.id === 'sync.writeState')
    expect(writes).toHaveLength(1)
    expect(writes[0].payload).toMatchObject({ state: { workspaces: [{ nodes: [{ agent }] }] } })
  },
)
