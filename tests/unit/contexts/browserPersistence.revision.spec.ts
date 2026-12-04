import {
  managedClaudeResumeState,
  rejectedManagedClaudeAgents,
} from '../../support/managedClaudeResumePersistenceFixtures'
import { normalizePersistedAppStateForMerge } from '../../../src/shared/sync/normalizePersistedAppStateForMerge'
import { expect, it, vi } from 'vitest'
import { createBrowserPersistenceApi } from '@app/renderer/browser/browserOpenCoveApi.persistence'
import { invokeBrowserControlSurface } from '@app/renderer/browser/browserControlSurface'
import { DEFAULT_AGENT_SETTINGS } from '@contexts/settings/domain/agentSettings'
import { createTerminalDisplayReference } from '@contexts/settings/domain/terminalDisplayCalibration'
import { createAppError } from '@shared/errors/appError'

function createDisplayReference(measuredAt: string) {
  return createTerminalDisplayReference({
    measurement: {
      fontSize: 14,
      fontFamily: 'monospace',
      lineHeight: 20,
      letterSpacing: 0,
      cols: 80,
      rows: 24,
      cssCellWidth: 8.4,
      cssCellHeight: 20,
      effectiveDpr: 1,
      windowDevicePixelRatio: 1,
      visualViewportScale: null,
      runtime: 'browser',
      measuredAt,
    },
    rendererKind: 'dom',
  })
}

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

it('keeps the first saved display baseline on a concurrent first capture', async () => {
  const api = createBrowserPersistenceApi()
  const state = {
    formatVersion: 1,
    activeWorkspaceId: null,
    workspaces: [],
    settings: DEFAULT_AGENT_SETTINGS,
  }
  const firstBaseline = createDisplayReference('2026-12-04T04:47:59.996Z')
  const secondBaseline = createDisplayReference('2026-12-04T04:48:00.196Z')
  const latest = {
    ...state,
    settings: { ...state.settings, terminalDisplayReference: firstBaseline },
  }
  const local = {
    ...state,
    settings: { ...state.settings, terminalDisplayReference: secondBaseline },
  }
  const invoke = vi.mocked(invokeBrowserControlSurface)
  invoke.mockReset()
  invoke
    .mockResolvedValueOnce({ state, revision: 1 })
    .mockResolvedValueOnce({ state: latest, revision: 2 })
    .mockRejectedValueOnce(
      createAppError('persistence.invalid_state', {
        details: { reason: 'revisionConflict' },
      }),
    )
    .mockResolvedValueOnce({ state: latest, revision: 2 })
    .mockResolvedValueOnce({ state: latest, revision: 3 })
  expect(await api.readAppState()).toMatchObject({ revision: 1 })
  await api.readAppState()
  // #911 I3: the merged candidate equals the remote snapshot (the first writer's
  // baseline wins), so the retry is a no-op and no second write is attempted.
  expect(await api.writeAppState({ state: local, baseRevision: 1 })).toMatchObject({
    ok: true,
    merged: true,
    revision: 2,
  })
  expect(invoke.mock.calls.filter(([call]) => call.id === 'sync.writeState')).toHaveLength(1)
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
