import { expect, it, vi } from 'vitest'
import { createNodeForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlUseCases'
import { createRuntimeDeps } from '../../../src/app/main/controlSurface/handlers/nodeControlRuntime'
import type { NodeControlAppStateStore } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import type { SpaceLocatorResolverDeps } from '../../../src/contexts/workspace/application/nodeControl/spaceLocator'
import { createMinimalState } from '../../contract/controlSurface/controlSurfaceHttpServer.sessionStreaming.testUtils'

function fixture(terminalFontSize?: number) {
  let state = createMinimalState('/repo', 'project', 'space')
  if (terminalFontSize) {
    state = { ...state, settings: { ...state.settings, terminalFontSize } } as typeof state
  }
  let revision = 1
  const store: NodeControlAppStateStore = {
    readAppState: async () => state,
    readAppStateRevision: async () => revision,
    writeAppState: vi.fn(async next => {
      state = next as typeof state
      return { ok: true, level: 'full', bytes: 1, revision: ++revision }
    }),
  }
  const locatorDeps: SpaceLocatorResolverDeps = {
    listMounts: async () => [],
    caller: { operationId: 'node.create', authority: null },
    listEndpoints: async () => [
      {
        endpointId: 'local',
        kind: 'local',
        displayName: 'Local',
        createdAt: '',
        updatedAt: '',
        remote: null,
      },
    ],
    listWorktreesForMount: async () => [],
    listWorktreesForWorkspace: async () => [],
  }
  const spawnTerminal = vi.fn(async () => ({
    sessionId: 'session',
    executionDirectory: '/repo',
    expectedDirectory: '/repo',
    startedAt: '2026-11-10',
  }))
  const launchAgent = vi.fn(async () => ({
    sessionId: 'agent-session',
    provider: 'codex' as const,
    prompt: '',
    model: null,
    effectiveModel: null,
    executionDirectory: '/repo',
    expectedDirectory: '/repo',
    startedAt: '2026-11-10',
    workerBinding: { endpointId: 'local', mountId: null },
  }))
  const runtime = { launchAgent, spawnTerminal, killSession: vi.fn() }
  return { store, locatorDeps, runtime, spawnTerminal, launchAgent }
}

it('spawns a CLI-created terminal at the estimate for its frame and font (#905)', async () => {
  const f = fixture()
  await createNodeForNodeControl({
    store: f.store,
    locatorDeps: f.locatorDeps,
    runtime: f.runtime,
    now: new Date(),
    input: {
      kind: 'terminal',
      space: { kind: 'spaceId', spaceId: 'space' },
      frame: { width: 900, height: 500 },
    },
  })

  // The 900 px width is clamped to the terminal maximum of 720 px: (720 - 26) / (13 * 0.6) = 88.97
  // and (500 - 52) / (13 * 1.15) = 29.97 at the default font size.
  expect(f.spawnTerminal).toHaveBeenCalledTimes(1)
  expect(f.spawnTerminal.mock.calls[0]?.[2]).toEqual({ cols: 88, rows: 29 })
})

it('estimates the CLI terminal size from the terminal font size setting (#905)', async () => {
  const f = fixture(20)
  await createNodeForNodeControl({
    store: f.store,
    locatorDeps: f.locatorDeps,
    runtime: f.runtime,
    now: new Date(),
    input: {
      kind: 'terminal',
      space: { kind: 'spaceId', spaceId: 'space' },
      frame: { width: 720, height: 500 },
    },
  })

  // At font 20 a cell is 12 x 23 px: (720 - 26) / 12 = 57.8 and (500 - 50) / 23 = 19.6.
  expect(f.spawnTerminal.mock.calls[0]?.[2]).toEqual({ cols: 57, rows: 19 })
})

async function createAgentAt(f: ReturnType<typeof fixture>) {
  await createNodeForNodeControl({
    store: f.store,
    locatorDeps: f.locatorDeps,
    runtime: f.runtime,
    now: new Date(),
    input: {
      kind: 'agent',
      space: { kind: 'spaceId', spaceId: 'space' },
      frame: { width: 760, height: 540 },
    },
  })
  return f.launchAgent.mock.calls[0] as unknown as unknown[]
}

it('launches a CLI-created agent at the estimate for its clamped frame at font 13 (#905)', async () => {
  const f = fixture()
  // The 760 x 540 frame is clamped to the agent range (400 x 520 to 720 x 1040): 720 x 540.
  // (720 - 26) / (13 * 0.6) = 88.97 and (540 - 50) / (13 * 1.15) = 32.8.
  expect((await createAgentAt(f))[2]).toEqual({ cols: 88, rows: 32 })
})

it('launches a CLI-created agent at the estimate for the terminal font size setting (#905)', async () => {
  const f = fixture(20)
  // The same 720 x 540 frame at font 20, a 12 x 23 px cell: (720 - 26) / 12 = 57.8 and
  // (540 - 50) / 23 = 21.3.
  expect((await createAgentAt(f))[2]).toEqual({ cols: 57, rows: 21 })
})

it('sends the resolved agent size in both launch payloads', async () => {
  for (const mount of [null, { mountId: 'mount-1' }]) {
    const invoke = vi.fn(async () => ({
      ok: true as const,
      value: { sessionId: 'session', provider: 'codex', executionContext: {} },
    }))
    const deps = createRuntimeDeps(
      { invoke } as never,
      { now: () => new Date() } as never,
      undefined,
    )

    await deps.launchAgent(
      {
        workspace: { id: 'project' },
        space: { id: 'space' },
        endpoint: { kind: 'local' },
        mount,
        workingDirectory: '/repo',
      } as never,
      { prompt: '', provider: 'codex', model: null } as never,
      { cols: 88, rows: 32 },
    )

    expect(invoke).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        id: mount ? 'session.launchAgentInMount' : 'session.launchAgent',
        payload: expect.objectContaining({ cols: 88, rows: 32 }),
      }),
    )
  }
})

it('sends the resolved size to the PTY instead of 80 x 24', async () => {
  const invoke = vi.fn(async () => ({
    ok: true as const,
    value: { sessionId: 'session', profileId: null, runtimeKind: 'posix' },
  }))
  const deps = createRuntimeDeps({ invoke } as never, { now: () => new Date() } as never, undefined)

  await deps.spawnTerminal(
    {
      workspace: { id: 'project' },
      space: { id: 'space' },
      endpoint: { kind: 'local' },
      mount: null,
      workingDirectory: '/repo',
    } as never,
    { shell: null, command: null, profileId: null } as never,
    { cols: 112, rows: 30 },
  )

  expect(invoke).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      id: 'pty.spawn',
      payload: expect.objectContaining({ cols: 112, rows: 30 }),
    }),
  )
})
