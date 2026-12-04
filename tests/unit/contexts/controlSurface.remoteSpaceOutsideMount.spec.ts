import { describe, expect, it, vi } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerSessionHandlers } from '../../../src/app/main/controlSurface/handlers/sessionHandlers'
import { registerSessionStreamingHandlers } from '../../../src/app/main/controlSurface/handlers/sessionStreamingHandlers'
import { createSessionNodeResolver } from '../../../src/app/main/controlSurface/handlers/sessionNodeResolver'
import { resolvePluginTarget } from '../../../src/app/main/controlSurface/handlers/pluginTargetResolution'
import {
  resolvePrepareOrReviveLaunchContext,
  spawnFallbackTerminal,
} from '../../../src/app/main/controlSurface/handlers/sessionPrepareOrReviveTerminalSpawn'
import type { ControlSurfaceContext } from '../../../src/app/main/controlSurface/types'
import type { PtyStreamHub } from '../../../src/app/main/controlSurface/ptyStream/ptyStreamHub'
import {
  createReadyTerminalAdmissionDeps,
  createTestAgentProviderRegistry,
} from './controlSurfaceTestTerminalAvailability'

// #892: a Space bound to a Worker whose folder is outside the Worker's mount is refused. It is never
// turned into a local launch (the old `mount: null`), and nothing is approved, spawned or written.
const ctx = { now: () => new Date('2026-12-03T00:00:00.000Z') } as ControlSurfaceContext

function mountOf(endpointId: string) {
  return {
    mountId: 'mount-1',
    projectId: 'ws1',
    name: 'Primary',
    sortOrder: 0,
    endpointId,
    targetId: 'target-1',
    rootPath: '/srv/project',
    rootUri: 'file:///srv/project',
    createdAt: '2026-05-10T00:00:00.000Z',
    updatedAt: '2026-05-10T00:00:00.000Z',
  }
}

function spaceOf(directoryPath: string) {
  return {
    id: 's1',
    name: 'Space A',
    directoryPath,
    targetMountId: 'mount-1',
    labelColor: null,
    nodeIds: ['node-1'],
    rect: null,
  }
}

function appStateOf(directoryPath: string, nodes: unknown[] = []) {
  return {
    formatVersion: 1,
    activeWorkspaceId: 'ws1',
    workspaces: [
      {
        id: 'ws1',
        name: 'Workspace',
        path: '/srv/project',
        worktreesRoot: '',
        viewport: { x: 0, y: 0, zoom: 1 },
        isMinimapVisible: true,
        spaces: [spaceOf(directoryPath)],
        activeSpaceId: null,
        nodes,
        spaceArchiveRecords: [],
      },
    ],
    settings: {},
  }
}

function storeOf(state: unknown) {
  return {
    readAppState: async () => state,
    writeAppState: vi.fn(async () => ({ ok: true, level: 'full', bytes: 1 })),
    readNodeScrollback: async () => null,
    consumeRecovery: () => null,
    dispose: () => undefined,
  }
}

function setup(endpointId: string, directoryPath: string) {
  const surface = createControlSurface()
  const admission = createReadyTerminalAdmissionDeps()
  const isPathApproved = vi.fn(async () => true)
  const spawnSession = vi.fn(async () => ({ sessionId: 'local-session' }))
  const store = storeOf(appStateOf(directoryPath))
  const topology = {
    listMounts: async () => ({ projectId: 'ws1', mounts: [mountOf(endpointId)] }),
  } as never
  const ptyRuntime = {
    spawnSession,
    write: () => undefined,
    resize: () => undefined,
    kill: () => undefined,
    onData: () => () => undefined,
    onExit: () => () => undefined,
    attach: () => undefined,
    detach: () => undefined,
    snapshot: () => '',
    startSessionStateWatcher: () => undefined,
    dispose: () => undefined,
  }
  const hub = {
    registerSessionMetadata: () => undefined,
    hasSession: () => false,
    listSessions: () => ({ sessions: [] }),
  } as unknown as PtyStreamHub
  const approvedWorkspaces = { registerRoot: async () => undefined, isPathApproved }
  registerSessionStreamingHandlers(surface, {
    terminalSpawnAdmission: admission.terminalSpawnAdmission,
    approvedWorkspaces,
    getPersistenceStore: async () => store as never,
    ptyRuntime: ptyRuntime as never,
    ptyStreamHub: hub,
    topology,
  })
  registerSessionHandlers(surface, {
    ...admission,
    agentProviderRegistry: createTestAgentProviderRegistry(),
    userDataPath: '/tmp/opencove-test-user-data',
    approvedWorkspaces,
    getPersistenceStore: async () => store as never,
    ptyRuntime: ptyRuntime as never,
    ptyStreamHub: hub,
    topology,
  })
  return { surface, isPathApproved, spawnSession, store }
}

const refused = {
  ok: false,
  error: { code: 'common.invalid_input', details: { reason: 'space_outside_worker_mount' } },
}

describe('a remote Space outside its Worker mount (Main)', () => {
  it('session.spawnTerminal refuses before any approval check or spawn', async () => {
    const f = setup('worker-1', '/srv/elsewhere')
    const result = await f.surface.invoke(ctx, {
      kind: 'command',
      id: 'session.spawnTerminal',
      payload: { spaceId: 's1' },
    })

    expect(result).toMatchObject(refused)
    expect(f.isPathApproved).not.toHaveBeenCalled()
    expect(f.spawnSession).not.toHaveBeenCalled()
    expect(f.store.writeAppState).not.toHaveBeenCalled()
  })

  it('session.launchAgent refuses before any approval check or spawn', async () => {
    const f = setup('worker-1', '/srv/elsewhere')
    const result = await f.surface.invoke(ctx, {
      kind: 'command',
      id: 'session.launchAgent',
      payload: { spaceId: 's1', prompt: 'hello' },
    })

    expect(result).toMatchObject(refused)
    expect(f.isPathApproved).not.toHaveBeenCalled()
    expect(f.spawnSession).not.toHaveBeenCalled()
    expect(f.store.writeAppState).not.toHaveBeenCalled()
  })

  it('still runs a local Space outside its local mount on this computer', async () => {
    const f = setup('local', '/srv/elsewhere')
    const result = await f.surface.invoke(ctx, {
      kind: 'command',
      id: 'session.spawnTerminal',
      payload: { spaceId: 's1' },
    })

    expect(f.isPathApproved).toHaveBeenCalledWith('/srv/elsewhere')
    expect(JSON.stringify(result)).not.toContain('space_outside_worker_mount')
  })

  it('reads a node of such a Space as worker.unavailable, never from the local disk', async () => {
    const node = {
      id: 'node-1',
      kind: 'agent',
      sessionId: 'session-1',
      agent: { provider: 'codex', executionDirectory: '/srv/elsewhere' },
    }
    const resolveNode = createSessionNodeResolver({
      getPersistenceStore: async () => storeOf(appStateOf('/srv/elsewhere', [node])) as never,
      topology: {
        listMounts: async () => ({ projectId: 'ws1', mounts: [mountOf('worker-1')] }),
      } as never,
      ptyRuntime: { getSessionRoute: () => null } as never,
      ptyStreamHub: { getSessionMetadata: () => null } as unknown as PtyStreamHub,
    })

    await expect(resolveNode('node-1')).rejects.toMatchObject({ code: 'worker.unavailable' })
  })

  it('does not resolve a plugin target outside the mount', async () => {
    await expect(
      resolvePluginTarget({ projectId: 'ws1', spaceId: 's1' } as never, {
        getPersistenceStore: async () => storeOf(appStateOf('/srv/elsewhere')) as never,
        topology: {
          listMounts: async () => ({ projectId: 'ws1', mounts: [mountOf('worker-1')] }),
          resolveMountTarget: async () => mountOf('worker-1'),
        } as never,
      }),
    ).rejects.toThrow(/outside the Worker's mounted folder/)
  })

  it('recovers a legacy terminal as outside the mount, not as a local launch or a lost Worker', async () => {
    const state = appStateOf('/srv/elsewhere')
    const workspace = state.workspaces[0]
    const context = await resolvePrepareOrReviveLaunchContext({
      controlSurface: {
        invoke: async () => ({
          ok: true,
          value: { projectId: 'ws1', mounts: [mountOf('worker-1')] },
        }),
      } as never,
      ctx,
      workspace: workspace as never,
      node: { id: 'node-1', kind: 'terminal' } as never,
      space: workspace.spaces[0] as never,
      cwd: '/srv/elsewhere',
    })

    expect(context.resolution).toBe('outside_mount')
    expect(context.reason).toBe('space_outside_worker_mount')
  })

  it('never spawns a fallback terminal for such a legacy node, whoever asks', async () => {
    const state = appStateOf('/srv/elsewhere')
    const workspace = state.workspaces[0]
    const invoke = vi.fn(async (_ctx: unknown, request: { id: string }) =>
      request.id === 'mount.list'
        ? { ok: true, value: { projectId: 'ws1', mounts: [mountOf('worker-1')] } }
        : { ok: true, value: { sessionId: 'must-not-spawn' } },
    )

    await expect(
      spawnFallbackTerminal({
        controlSurface: { invoke } as never,
        ctx,
        workspace: workspace as never,
        node: { id: 'node-1', kind: 'terminal' } as never,
        space: workspace.spaces[0] as never,
        cwd: '/srv/elsewhere',
        profileId: null,
        geometry: { cols: 100, rows: 30 },
      }),
    ).rejects.toMatchObject({
      code: 'common.invalid_input',
      details: { reason: 'space_outside_worker_mount' },
    })
    expect(invoke.mock.calls.map(([, request]) => request.id)).toEqual(['mount.list'])
  })
})
