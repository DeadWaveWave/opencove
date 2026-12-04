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
  const runtime = { launchAgent: vi.fn(), spawnTerminal, killSession: vi.fn() }
  return { store, locatorDeps, runtime, spawnTerminal }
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
  // and (500 - 50) / (13 * 1.15) = 30.1 at the default font size.
  expect(f.spawnTerminal).toHaveBeenCalledTimes(1)
  expect(f.spawnTerminal.mock.calls[0]?.[2]).toEqual({ cols: 88, rows: 30 })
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
