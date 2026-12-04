import { withWorkerCompatibility } from '../../support/workerCompatibilityFetch'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRemotePersistenceStore } from '../../../src/app/main/controlSurface/remote/remotePersistenceStore'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import { createTerminalDisplayReference } from '../../../src/contexts/settings/domain/terminalDisplayCalibration'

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

function createSettings(source: string) {
  return { ...DEFAULT_AGENT_SETTINGS, releaseNotesSeenVersion: source }
}

function createMergeState(positionX: number, source: string) {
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
    settings: createSettings(source),
  }
}

describe('remote persistence store', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('re-resolves the worker endpoint for each request', async () => {
    const firstState = {
      formatVersion: 1,
      activeWorkspaceId: null,
      workspaces: [],
      settings: createSettings('first'),
    }
    const secondState = {
      formatVersion: 1,
      activeWorkspaceId: null,
      workspaces: [],
      settings: createSettings('second'),
    }
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        text: async () =>
          JSON.stringify({
            __opencoveControlEnvelope: true,
            ok: true,
            value: { revision: 1, state: firstState },
          }),
        status: 200,
      })
      .mockResolvedValueOnce({
        text: async () =>
          JSON.stringify({
            __opencoveControlEnvelope: true,
            ok: true,
            value: { revision: 2, state: secondState },
          }),
        status: 200,
      })

    vi.stubGlobal('fetch', withWorkerCompatibility(fetchMock as typeof fetch))

    const endpoints = [
      { hostname: '127.0.0.1', port: 4310, token: 'token-1' },
      { hostname: '127.0.0.1', port: 56277, token: 'token-2' },
    ]
    let index = 0
    const store = createRemotePersistenceStore(async () => endpoints[index++] ?? null)

    await expect(store.readAppState()).resolves.toEqual(firstState)
    await expect(store.readAppState()).resolves.toEqual(secondState)

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'http://127.0.0.1:4310/invoke',
      expect.objectContaining({
        headers: expect.objectContaining({
          authorization: 'Bearer token-1',
        }),
      }),
    )
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'http://127.0.0.1:56277/invoke',
      expect.objectContaining({
        headers: expect.objectContaining({
          authorization: 'Bearer token-2',
        }),
      }),
    )
  })

  it('keeps a successful remote no-state read as null', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      text: async () =>
        JSON.stringify({
          __opencoveControlEnvelope: true,
          ok: true,
          value: { revision: 0, state: null },
        }),
      status: 200,
    })
    vi.stubGlobal('fetch', withWorkerCompatibility(fetchMock as typeof fetch))
    const store = createRemotePersistenceStore(async () => ({
      hostname: '127.0.0.1',
      port: 4310,
      token: 'token-1',
    }))

    await expect(store.readAppState()).resolves.toBeNull()
  })

  it('rejects a remote app-state transport failure as unavailable', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('simulated transport failure'))
    vi.stubGlobal('fetch', withWorkerCompatibility(fetchMock as typeof fetch))
    const store = createRemotePersistenceStore(async () => ({
      hostname: '127.0.0.1',
      port: 4310,
      token: 'token-1',
    }))

    await expect(store.readAppState()).rejects.toMatchObject({
      code: 'persistence.unavailable',
    })
  })

  it.each([
    ['a null response body', null],
    [
      'a success envelope without an ok discriminator',
      {
        __opencoveControlEnvelope: true,
        value: { revision: 0, state: null },
      },
    ],
    ['a success envelope without a value', { __opencoveControlEnvelope: true, ok: true }],
    ['a null success value', { __opencoveControlEnvelope: true, ok: true, value: null }],
    [
      'a value without revision',
      { __opencoveControlEnvelope: true, ok: true, value: { state: null } },
    ],
    [
      'a value without state',
      { __opencoveControlEnvelope: true, ok: true, value: { revision: 0 } },
    ],
    [
      'a negative revision',
      { __opencoveControlEnvelope: true, ok: true, value: { revision: -1, state: null } },
    ],
    [
      'a fractional revision',
      { __opencoveControlEnvelope: true, ok: true, value: { revision: 1.5, state: null } },
    ],
    [
      'an unsafe revision',
      {
        __opencoveControlEnvelope: true,
        ok: true,
        value: { revision: Number.MAX_SAFE_INTEGER + 1, state: null },
      },
    ],
    [
      'an invalid persisted state',
      { __opencoveControlEnvelope: true, ok: true, value: { revision: 0, state: {} } },
    ],
    [
      'a nested malformed persisted state',
      {
        __opencoveControlEnvelope: true,
        ok: true,
        value: {
          revision: 1,
          state: {
            formatVersion: 1,
            activeWorkspaceId: null,
            workspaces: [{ id: 'workspace-without-runtime-shape' }],
            settings: {},
          },
        },
      },
    ],
  ])('rejects %s as unavailable', async (_label, responseBody) => {
    const fetchMock = vi.fn().mockResolvedValue({
      text: async () => JSON.stringify(responseBody),
      status: 200,
    })
    vi.stubGlobal('fetch', withWorkerCompatibility(fetchMock as typeof fetch))
    const store = createRemotePersistenceStore(async () => ({
      hostname: '127.0.0.1',
      port: 4310,
      token: 'token-1',
    }))

    await expect(store.readAppState()).rejects.toMatchObject({
      code: 'persistence.unavailable',
    })
  })

  it('updates the last-known sync snapshot only after a remote read validates', async () => {
    const initialState = {
      formatVersion: 1,
      activeWorkspaceId: null,
      workspaces: [],
      settings: createSettings('initial'),
    }
    const nextState = {
      formatVersion: 1,
      activeWorkspaceId: null,
      workspaces: [],
      settings: createSettings('next'),
    }
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        text: async () =>
          JSON.stringify({
            __opencoveControlEnvelope: true,
            ok: true,
            value: { revision: 7, state: initialState },
          }),
        status: 200,
      })
      .mockResolvedValueOnce({
        text: async () =>
          JSON.stringify({
            __opencoveControlEnvelope: true,
            ok: true,
            value: { revision: 9, state: {} },
          }),
        status: 200,
      })
      .mockResolvedValueOnce({
        text: async () =>
          JSON.stringify({
            __opencoveControlEnvelope: true,
            ok: true,
            value: { revision: 8 },
          }),
        status: 200,
      })
    vi.stubGlobal('fetch', withWorkerCompatibility(fetchMock as typeof fetch))
    const store = createRemotePersistenceStore(async () => ({
      hostname: '127.0.0.1',
      port: 4310,
      token: 'token-1',
    }))

    await expect(store.readAppState()).resolves.toEqual(initialState)
    await expect(store.readAppState()).rejects.toMatchObject({
      code: 'persistence.unavailable',
    })
    await expect(store.writeAppState(nextState)).resolves.toMatchObject({
      ok: true,
      revision: 8,
    })

    const writeRequest = JSON.parse(
      String((fetchMock.mock.calls[2]?.[1] as { body?: unknown } | undefined)?.body ?? ''),
    ) as { payload?: { baseRevision?: unknown } }
    expect(writeRequest.payload?.baseRevision).toBe(7)
  })

  it('uses the validated preflight state as the three-way merge base on first-write conflict', async () => {
    const initialState = createMergeState(0, 'initial')
    const remoteState = createMergeState(10, 'remote')
    const localState = createMergeState(0, 'local')
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        text: async () =>
          JSON.stringify({
            __opencoveControlEnvelope: true,
            ok: true,
            value: { revision: 1, state: initialState },
          }),
        status: 200,
      })
      .mockResolvedValueOnce({
        text: async () =>
          JSON.stringify({
            __opencoveControlEnvelope: true,
            ok: false,
            error: {
              code: 'persistence.invalid_state',
              debugMessage: 'revision conflict',
            },
          }),
        status: 409,
      })
      .mockResolvedValueOnce({
        text: async () =>
          JSON.stringify({
            __opencoveControlEnvelope: true,
            ok: true,
            value: { revision: 2, state: remoteState },
          }),
        status: 200,
      })
      .mockResolvedValueOnce({
        text: async () =>
          JSON.stringify({
            __opencoveControlEnvelope: true,
            ok: true,
            value: { revision: 3 },
          }),
        status: 200,
      })
    vi.stubGlobal('fetch', withWorkerCompatibility(fetchMock as typeof fetch))
    const store = createRemotePersistenceStore(async () => ({
      hostname: '127.0.0.1',
      port: 4310,
      token: 'token-1',
    }))

    await expect(store.writeAppState(localState)).resolves.toMatchObject({
      ok: true,
      revision: 3,
    })
    const retryRequest = JSON.parse(
      String((fetchMock.mock.calls[3]?.[1] as { body?: unknown } | undefined)?.body ?? ''),
    ) as {
      payload?: {
        state?: { workspaces?: Array<{ nodes?: Array<{ position?: { x?: number } }> }> }
      }
    }
    expect(retryRequest.payload?.state?.workspaces?.[0]?.nodes?.[0]?.position?.x).toBe(10)
  })

  it('keeps the first saved display baseline on a concurrent first capture', async () => {
    const initialState = createMergeState(0, 'initial')
    const remoteState = {
      ...createMergeState(10, 'remote'),
      settings: {
        ...createSettings('remote'),
        terminalDisplayReference: createDisplayReference('2026-12-04T04:47:59.996Z'),
      },
    }
    const localState = {
      ...createMergeState(0, 'remote'),
      settings: {
        ...createSettings('remote'),
        terminalDisplayReference: createDisplayReference('2026-12-04T04:48:00.196Z'),
      },
    }
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        text: async () =>
          JSON.stringify({
            __opencoveControlEnvelope: true,
            ok: true,
            value: { revision: 1, state: initialState },
          }),
        status: 200,
      })
      .mockResolvedValueOnce({
        text: async () =>
          JSON.stringify({
            __opencoveControlEnvelope: true,
            ok: false,
            error: {
              code: 'persistence.invalid_state',
              debugMessage: 'revision conflict',
            },
          }),
        status: 409,
      })
      .mockResolvedValueOnce({
        text: async () =>
          JSON.stringify({
            __opencoveControlEnvelope: true,
            ok: true,
            value: { revision: 2, state: remoteState },
          }),
        status: 200,
      })
      .mockResolvedValueOnce({
        text: async () =>
          JSON.stringify({
            __opencoveControlEnvelope: true,
            ok: true,
            value: { revision: 3 },
          }),
        status: 200,
      })
    vi.stubGlobal('fetch', withWorkerCompatibility(fetchMock as typeof fetch))
    const store = createRemotePersistenceStore(async () => ({
      hostname: '127.0.0.1',
      port: 4310,
      token: 'token-1',
    }))

    // #911 I3: the merged candidate equals the remote snapshot (the first writer's
    // baseline wins), so the retry is a no-op and no second write is attempted.
    await expect(store.writeAppState(localState)).resolves.toMatchObject({
      ok: true,
      revision: 2,
      merged: true,
    })
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('fails a write closed when its required base snapshot is malformed', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      text: async () =>
        JSON.stringify({
          __opencoveControlEnvelope: true,
          ok: true,
          value: { revision: 7, state: {} },
        }),
      status: 200,
    })
    vi.stubGlobal('fetch', withWorkerCompatibility(fetchMock as typeof fetch))
    const store = createRemotePersistenceStore(async () => ({
      hostname: '127.0.0.1',
      port: 4310,
      token: 'token-1',
    }))

    await expect(
      store.writeAppState({
        formatVersion: 1,
        activeWorkspaceId: null,
        workspaces: [],
        settings: createSettings('local'),
      }),
    ).resolves.toMatchObject({ ok: false, reason: 'io' })
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('fails a conflict retry closed when the refreshed snapshot is malformed', async () => {
    const initialState = {
      formatVersion: 1,
      activeWorkspaceId: null,
      workspaces: [],
      settings: createSettings('initial'),
    }
    const localState = {
      formatVersion: 1,
      activeWorkspaceId: null,
      workspaces: [],
      settings: createSettings('local'),
    }
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        text: async () =>
          JSON.stringify({
            __opencoveControlEnvelope: true,
            ok: true,
            value: { revision: 7, state: initialState },
          }),
        status: 200,
      })
      .mockResolvedValueOnce({
        text: async () =>
          JSON.stringify({
            __opencoveControlEnvelope: true,
            ok: false,
            error: {
              code: 'persistence.invalid_state',
              debugMessage: 'revision conflict',
            },
          }),
        status: 409,
      })
      .mockResolvedValueOnce({
        text: async () =>
          JSON.stringify({
            __opencoveControlEnvelope: true,
            ok: true,
            value: { revision: 8, state: {} },
          }),
        status: 200,
      })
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

  it('passes agent placeholder scrollback requests through to the worker', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        text: async () =>
          JSON.stringify({
            __opencoveControlEnvelope: true,
            ok: true,
            value: 'PLACEHOLDER_SCROLLBACK',
          }),
        status: 200,
      })
      .mockResolvedValueOnce({
        text: async () =>
          JSON.stringify({
            __opencoveControlEnvelope: true,
            ok: true,
            value: { ok: true, level: 'full', bytes: 19 },
          }),
        status: 200,
      })

    vi.stubGlobal('fetch', withWorkerCompatibility(fetchMock as typeof fetch))

    const store = createRemotePersistenceStore(async () => ({
      hostname: '127.0.0.1',
      port: 4310,
      token: 'token-1',
    }))

    await expect(store.readAgentNodePlaceholderScrollback('node-1')).resolves.toEqual(
      'PLACEHOLDER_SCROLLBACK',
    )
    await expect(
      store.writeAgentNodePlaceholderScrollback('node-1', 'PLACEHOLDER_SCROLLBACK'),
    ).resolves.toEqual({ ok: true, level: 'full', bytes: 19 })

    const firstRequest = JSON.parse(
      String((fetchMock.mock.calls[0]?.[1] as { body?: unknown } | undefined)?.body ?? ''),
    ) as { kind?: unknown; id?: unknown; payload?: unknown }
    expect(firstRequest).toEqual({
      kind: 'query',
      id: 'sync.readAgentNodePlaceholderScrollback',
      payload: { nodeId: 'node-1' },
    })

    const secondRequest = JSON.parse(
      String((fetchMock.mock.calls[1]?.[1] as { body?: unknown } | undefined)?.body ?? ''),
    ) as { kind?: unknown; id?: unknown; payload?: unknown }
    expect(secondRequest).toEqual({
      kind: 'command',
      id: 'sync.writeAgentNodePlaceholderScrollback',
      payload: { nodeId: 'node-1', scrollback: 'PLACEHOLDER_SCROLLBACK' },
    })
  })
})
