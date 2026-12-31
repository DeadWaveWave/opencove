import { withWorkerCompatibility } from '../../support/workerCompatibilityFetch'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRemotePersistenceStore } from '../../../src/app/main/controlSurface/remote/remotePersistenceStore'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'

function createMergeState(positionX: number, revisionName: string) {
  return {
    formatVersion: 1,
    activeWorkspaceId: 'workspace-1',
    workspaces: [
      {
        id: 'workspace-1',
        name: 'Workspace',
        path: '/workspace',
        worktreesRoot: '/worktrees',
        nodes: [
          {
            id: 'node-1',
            title: 'Terminal',
            position: { x: positionX, y: 0 },
            width: 400,
            height: 300,
            kind: 'terminal',
            status: null,
            startedAt: null,
            endedAt: null,
            exitCode: null,
            lastError: null,
            scrollback: null,
            agent: null,
            task: null,
          },
        ],
        viewport: { x: 0, y: 0, zoom: 1 },
        isMinimapVisible: true,
        spaces: [],
        activeSpaceId: null,
        spaceArchiveRecords: [],
      },
    ],
    settings: { ...DEFAULT_AGENT_SETTINGS, releaseNotesSeenVersion: revisionName },
  }
}

function response(value: unknown, status = 200) {
  return { text: async () => JSON.stringify(value), status }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('remote persistence conflict validation', () => {
  it('preserves a legacy raw read while privately normalizing merge authority', async () => {
    const legacyState = {
      formatVersion: 1,
      activeWorkspaceId: 'workspace-legacy',
      workspaces: [
        {
          id: 'workspace-legacy',
          name: 'Legacy workspace',
          path: '/legacy',
          nodes: [
            {
              id: 'terminal-legacy',
              title: 'Legacy terminal',
              position: { x: 0, y: 0 },
              width: 400,
              height: 300,
              kind: 'terminal',
            },
          ],
        },
      ],
      settings: { language: 'zh-CN' },
    }
    const fetchMock = vi.fn().mockResolvedValue(
      response({
        __opencoveControlEnvelope: true,
        ok: true,
        value: { revision: 4, state: legacyState },
      }),
    )
    vi.stubGlobal('fetch', withWorkerCompatibility(fetchMock as typeof fetch))
    const store = createRemotePersistenceStore(async () => ({
      hostname: '127.0.0.1',
      port: 4310,
      token: 'token-1',
    }))

    await expect(store.readAppState()).resolves.toEqual(legacyState)
  })

  it('reads a document whose archived Space contained a plugin window', async () => {
    const state = createMergeState(0, 'initial')
    Object.assign(state.workspaces[0]!, {
      spaceArchiveRecords: [
        {
          id: 'archive-1',
          archivedAt: '2026-12-01T10:00:00.000Z',
          git: null,
          space: { id: 'space-1', name: 'Review' },
          nodes: [
            {
              kind: 'plugin',
              id: 'plugin-1',
              title: 'Board',
              frame: { position: { x: 0, y: 0 }, size: { width: 300, height: 200 } },
              labelColorOverride: null,
              pluginId: 'board',
              schemaVersion: 1,
              repoPath: '/repo',
              mountId: null,
            },
          ],
        },
      ],
    })
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        response({ __opencoveControlEnvelope: true, ok: true, value: { revision: 4, state } }),
      )
    vi.stubGlobal('fetch', withWorkerCompatibility(fetchMock as typeof fetch))
    const store = createRemotePersistenceStore(async () => ({
      hostname: '127.0.0.1',
      port: 4310,
      token: 'token-1',
    }))

    await expect(store.readAppStateSnapshot!()).resolves.toEqual({ revision: 4, state })
  })

  it('does not retry malformed node ownership as an unmerged overwrite', async () => {
    const initialState = createMergeState(0, 'initial')
    const latestState = createMergeState(10, 'latest')
    const localState = createMergeState(0, 'local')
    Object.assign(localState.workspaces[0]!.nodes[0]!, {
      workerBinding: { endpointId: 'local', mountId: 42 },
    })
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        response({
          __opencoveControlEnvelope: true,
          ok: true,
          value: { revision: 7, state: initialState },
        }),
      )
      .mockResolvedValueOnce(
        response(
          {
            __opencoveControlEnvelope: true,
            ok: false,
            error: { code: 'persistence.invalid_state', debugMessage: 'revision conflict' },
          },
          409,
        ),
      )
      .mockResolvedValueOnce(
        response({
          __opencoveControlEnvelope: true,
          ok: true,
          value: { revision: 8, state: latestState },
        }),
      )
      .mockResolvedValueOnce(
        response({
          __opencoveControlEnvelope: true,
          ok: true,
          value: { revision: 9 },
        }),
      )
    vi.stubGlobal('fetch', withWorkerCompatibility(fetchMock as typeof fetch))
    const store = createRemotePersistenceStore(async () => ({
      hostname: '127.0.0.1',
      port: 4310,
      token: 'token-1',
    }))

    await expect(store.readAppState()).resolves.toEqual(initialState)
    await expect(store.writeAppState(localState)).resolves.toMatchObject({
      ok: false,
      reason: 'io',
    })
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  // A value with a defined normal form is never a reason to refuse a save: a Settings field may hold
  // what is being typed at the moment another writer commits.
  it.each([
    ['an out-of-range number', { terminalFontSize: 30 }, { terminalFontSize: 22 }],
    ['an emptied number', { uiFontSize: 0 }, { uiFontSize: 14 }],
    ['text being typed', { terminalFontFamily: 'Mono ' }, { terminalFontFamily: 'Mono' }],
    ['a value of another release', { language: 'unknown' }, { language: 'en' }],
  ])('normalizes %s and merges the save on a conflict', async (_label, typed, stored) => {
    const initialState = createMergeState(0, 'initial')
    const latestState = createMergeState(0, 'initial')
    latestState.workspaces[0]!.name = 'Renamed elsewhere'
    const localState = createMergeState(500, 'initial')
    Object.assign(localState.settings, typed)
    const reply = (envelope: Record<string, unknown>, status?: number) =>
      response({ __opencoveControlEnvelope: true, ...envelope }, status)
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(reply({ ok: true, value: { revision: 7, state: initialState } }))
      .mockResolvedValueOnce(
        reply(
          {
            ok: false,
            error: { code: 'persistence.invalid_state', debugMessage: 'revision conflict' },
          },
          409,
        ),
      )
      .mockResolvedValueOnce(reply({ ok: true, value: { revision: 8, state: latestState } }))
      .mockResolvedValueOnce(reply({ ok: true, value: { revision: 9, corrected: false } }))
    vi.stubGlobal('fetch', withWorkerCompatibility(fetchMock as typeof fetch))
    const store = createRemotePersistenceStore(async () => ({
      hostname: '127.0.0.1',
      port: 4310,
      token: 'token-1',
    }))

    await store.readAppState()
    await expect(store.writeAppState(localState, { baseRevision: 7 })).resolves.toMatchObject({
      ok: true,
      revision: 9,
      merged: true,
    })
    const written = JSON.parse(String(fetchMock.mock.calls[3]![1].body)) as {
      payload: { baseRevision: number; state: typeof localState }
    }
    expect(written.payload.baseRevision).toBe(8)
    expect(written.payload.state).toMatchObject({
      settings: stored,
      workspaces: [{ name: 'Renamed elsewhere', nodes: [{ position: { x: 500, y: 0 } }] }],
    })
  })
})
