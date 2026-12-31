import { describe, expect, it, vi } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerNodeControlHandlers } from '../../../src/app/main/controlSurface/handlers/nodeControlHandlers'
import type { ControlSurfaceContext } from '../../../src/app/main/controlSurface/types'
import type { WorkerTopologyStore } from '../../../src/app/main/controlSurface/topology/topologyStore'
import type { MountDto, WorkerEndpointDto } from '../../../src/shared/contracts/dto'
import { OpenCoveAppError } from '../../../src/shared/errors/appError'
import {
  createNodeForNodeControl,
  type NodeControlRuntimeDeps,
} from '../../../src/contexts/workspace/application/nodeControl/nodeControlUseCases'
import { resolveCanvasFocusTargetForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlFocus'
import {
  resolveSpaceLocatorForNodeControl,
  type SpaceLocatorResolverDeps,
} from '../../../src/contexts/workspace/application/nodeControl/spaceLocator'
import type {
  NodeControlAppState,
  NodeControlAppStateStore,
  NodeControlNode,
} from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'

const ctx: ControlSurfaceContext = {
  now: () => new Date('2026-04-25T00:00:00.000Z'),
}

const localEndpoint: WorkerEndpointDto = {
  endpointId: 'local',
  kind: 'local',
  displayName: 'Local',
  createdAt: '2026-04-25T00:00:00.000Z',
  updatedAt: '2026-04-25T00:00:00.000Z',
  remote: null,
}

const remoteEndpoint: WorkerEndpointDto = {
  endpointId: 'endpoint-1',
  kind: 'remote_worker',
  displayName: 'Worker A',
  createdAt: '2026-04-25T00:00:00.000Z',
  updatedAt: '2026-04-25T00:00:00.000Z',
  access: null,
  remote: {
    hostname: '127.0.0.1',
    port: 39291,
  },
}

function createSpace(
  overrides: Partial<NodeControlAppState['workspaces'][number]['spaces'][number]>,
) {
  return {
    id: 'space-1',
    name: 'Space',
    directoryPath: '/repo',
    targetMountId: null,
    labelColor: null,
    nodeIds: [],
    rect: null,
    ...overrides,
  }
}

function createNode(overrides: Partial<NodeControlNode>): NodeControlNode {
  return {
    id: 'node-1',
    sessionId: null,
    title: 'Node',
    titlePinnedByUser: false,
    position: { x: 0, y: 0 },
    width: 320,
    height: 240,
    kind: 'note',
    profileId: null,
    runtimeKind: null,
    terminalProviderHint: null,
    labelColorOverride: null,
    status: null,
    startedAt: null,
    endedAt: null,
    exitCode: null,
    lastError: null,
    executionDirectory: null,
    expectedDirectory: null,
    agent: null,
    task: { text: '' },
    scrollback: null,
    ...overrides,
  }
}

function createAppState(overrides: Partial<NodeControlAppState> = {}): NodeControlAppState {
  return {
    formatVersion: 1,
    activeWorkspaceId: 'project-1',
    workspaces: [
      {
        id: 'project-1',
        name: 'Project',
        path: '/repo',
        worktreesRoot: '',
        pullRequestBaseBranchOptions: [],
        environmentVariables: {},
        spaceArchiveRecords: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        isMinimapVisible: true,
        spaces: [createSpace({ id: 'space-1' })],
        activeSpaceId: 'space-1',
        nodes: [],
      },
    ],
    settings: {},
    ...overrides,
  }
}

function createLocatorDeps(
  overrides: Partial<SpaceLocatorResolverDeps> = {},
): SpaceLocatorResolverDeps {
  return {
    caller: { operationId: 'node.create', authority: null },
    listEndpoints: async () => [localEndpoint],
    listMounts: async () => [],
    listWorktreesForMount: async () => [],
    listWorktreesForWorkspace: async () => [],
    ...overrides,
  }
}

function createStateStore(initial: NodeControlAppState): {
  store: NodeControlAppStateStore
  getState: () => NodeControlAppState
  getWrites: () => NodeControlAppState[]
} {
  let state = initial
  let revision = 1
  const writes: NodeControlAppState[] = []

  return {
    store: {
      readAppState: async () => state,
      readAppStateRevision: async () => revision,
      writeAppState: async next => {
        state = next
        writes.push(next)
        revision += 1
        return { ok: true, level: 'full', bytes: 1, revision }
      },
    },
    getState: () => state,
    getWrites: () => writes,
  }
}

describe('node control application use cases', () => {
  it('returns structured ambiguity for duplicate space names', async () => {
    const state = createAppState({
      workspaces: [
        {
          ...createAppState().workspaces[0],
          spaces: [
            createSpace({ id: 'space-a', name: 'Review', directoryPath: '/repo/a' }),
            createSpace({ id: 'space-b', name: 'Review', directoryPath: '/repo/b' }),
          ],
        },
      ],
    })

    await expect(
      resolveSpaceLocatorForNodeControl(state, createLocatorDeps(), {
        kind: 'spaceName',
        name: 'Review',
      }),
    ).rejects.toMatchObject({
      code: 'space.ambiguous',
      details: {
        candidates: [
          expect.objectContaining({ spaceId: 'space-a', matchReason: 'space-name' }),
          expect.objectContaining({ spaceId: 'space-b', matchReason: 'space-name' }),
        ],
      },
    } satisfies Partial<OpenCoveAppError>)
  })

  it('creates a terminal node in the uniquely resolved worker path space', async () => {
    const { store, getState } = createStateStore(
      createAppState({
        workspaces: [
          {
            ...createAppState().workspaces[0],
            spaces: [
              createSpace({ id: 'space-root', directoryPath: '/repo' }),
              createSpace({ id: 'space-app', directoryPath: '/repo/packages/app' }),
            ],
          },
        ],
      }),
    )
    const spawnTerminal = vi.fn(async () => ({
      sessionId: 'term-1',
      executionDirectory: '/repo/packages/app',
      expectedDirectory: '/repo/packages/app',
      startedAt: '2026-04-25T00:00:00.000Z',
      profileId: 'default',
      runtimeKind: 'posix',
    }))
    const runtime: NodeControlRuntimeDeps = {
      launchAgent: async () => {
        throw new Error('unexpected agent launch')
      },
      spawnTerminal,
      killSession: async () => undefined,
    }

    const result = await createNodeForNodeControl({
      store,
      locatorDeps: createLocatorDeps(),
      runtime,
      now: ctx.now(),
      input: {
        kind: 'terminal',
        space: {
          kind: 'workerPath',
          worker: 'local',
          path: '/repo/packages/app/src',
        },
        data: { profileId: 'default' },
      },
    })

    expect(result.spaceId).toBe('space-app')
    expect(result.node.kind).toBe('terminal')
    expect(result.node.sessionId).toBe('term-1')
    expect(spawnTerminal).toHaveBeenCalledTimes(1)
    expect(getState().workspaces[0].spaces[1].nodeIds).toEqual([result.node.id])
  })

  it('repairs stale target mounts during node-control space resolution', async () => {
    const state = createAppState({
      workspaces: [
        {
          ...createAppState().workspaces[0],
          spaces: [
            createSpace({
              id: 'space-mounted',
              directoryPath: '/repo/worktrees/feature-x',
              targetMountId: 'stale-mount',
            }),
          ],
        },
      ],
    })

    const resolved = await resolveSpaceLocatorForNodeControl(
      state,
      createLocatorDeps({
        caller: { operationId: 'node.create', authority: null },
        listEndpoints: async () => [localEndpoint, remoteEndpoint],
        listMounts: async () => [
          {
            mountId: 'mount-1',
            projectId: 'project-1',
            name: 'Primary',
            sortOrder: 0,
            endpointId: 'endpoint-1',
            targetId: 'target-1',
            rootPath: '/repo',
            rootUri: 'file:///repo',
            createdAt: '2026-04-25T00:00:00.000Z',
            updatedAt: '2026-04-25T00:00:00.000Z',
          },
        ],
      }),
      { kind: 'spaceId', spaceId: 'space-mounted' },
    )

    expect(resolved.workingDirectory).toBe('/repo/worktrees/feature-x')
    expect(resolved.mount?.mountId).toBe('mount-1')
    expect(resolved.endpoint.endpointId).toBe('endpoint-1')
  })

  // #892: a remote Space whose directory left its Worker's mount is still that Worker's Space.
  it('keeps the Worker of a remote Space whose directory is outside its mount', async () => {
    const state = createAppState({
      workspaces: [
        {
          ...createAppState().workspaces[0],
          spaces: [
            createSpace({
              id: 'space-remote',
              directoryPath: '/srv/elsewhere',
              targetMountId: 'mount-1',
            }),
          ],
        },
      ],
    })

    const resolved = await resolveSpaceLocatorForNodeControl(
      state,
      createLocatorDeps({
        caller: { operationId: 'node.create', authority: null },
        listEndpoints: async () => [localEndpoint, remoteEndpoint],
        listMounts: async () => [
          {
            mountId: 'mount-1',
            projectId: 'project-1',
            name: 'Primary',
            sortOrder: 0,
            endpointId: 'endpoint-1',
            targetId: 'target-1',
            rootPath: '/srv/project',
            rootUri: 'file:///srv/project',
            createdAt: '2026-04-25T00:00:00.000Z',
            updatedAt: '2026-04-25T00:00:00.000Z',
          },
        ],
      }),
      { kind: 'spaceId', spaceId: 'space-remote' },
    )

    expect(resolved.mount?.mountId).toBe('mount-1')
    expect(resolved.endpoint.endpointId).toBe('endpoint-1')
  })

  // T2: the locator matches by whole path segments, folds only what the shared rule folds, and
  // prefers the deepest containing Space.
  describe('worker path and branch locators', () => {
    function stateWithSpaces(directories: string[]): NodeControlAppState {
      return createAppState({
        workspaces: [
          {
            ...createAppState().workspaces[0],
            spaces: directories.map((directoryPath, index) =>
              createSpace({ id: `space-${index}`, name: `Space ${index}`, directoryPath }),
            ),
          },
        ],
      })
    }

    it('does not match a sibling folder that only shares a prefix', async () => {
      await expect(
        resolveSpaceLocatorForNodeControl(stateWithSpaces(['/srv/project']), createLocatorDeps(), {
          kind: 'workerPath',
          worker: 'local',
          path: '/srv/project2/x',
        }),
      ).rejects.toMatchObject({ code: 'space.not_found' })
    })

    // #995: what `pwd` or a tool prints on the Worker is the root's real path.
    it('finds a Space by the real path of its mount root, only when nothing is there as written', async () => {
      const mount: MountDto = {
        mountId: 'mount-1',
        projectId: 'project-1',
        name: 'Primary',
        sortOrder: 0,
        endpointId: 'endpoint-1',
        targetId: 'target-1',
        rootPath: '/home/me/project',
        rootUri: 'file:///home/me/project',
        canonicalRootPath: '/data/me/project',
        createdAt: '2026-04-25T00:00:00.000Z',
        updatedAt: '2026-04-25T00:00:00.000Z',
      }
      const locate = async (path: string, mounts: MountDto[] = [mount]) => {
        const state = createAppState({
          workspaces: [
            {
              ...createAppState().workspaces[0],
              spaces: [
                createSpace({
                  id: 'root',
                  directoryPath: '/home/me/project',
                  targetMountId: 'mount-1',
                }),
                createSpace({
                  id: 'app',
                  directoryPath: '/home/me/project/app',
                  targetMountId: 'mount-1',
                }),
                createSpace({
                  id: 'other',
                  directoryPath: '/data/me/project/tools',
                  targetMountId: 'mount-2',
                }),
              ],
            },
          ],
        })
        return (
          await resolveSpaceLocatorForNodeControl(
            state,
            createLocatorDeps({
              listEndpoints: async () => [localEndpoint, remoteEndpoint],
              listMounts: async () => mounts,
            }),
            { kind: 'workerPath', worker: 'endpoint-1', path },
          )
        ).space.id
      }

      expect(await locate('/data/me/project/app/src')).toBe('app')
      expect(await locate('/data/me/project/docs')).toBe('root')
      await expect(locate('/data/me/project2')).rejects.toMatchObject({ code: 'space.not_found' })
      const written: MountDto = {
        ...mount,
        mountId: 'mount-2',
        rootPath: '/data/me/project/tools',
        rootUri: 'file:///data/me/project/tools',
        canonicalRootPath: undefined,
      }
      expect(await locate('/data/me/project/tools/x', [mount, written])).toBe('other')
    })

    it('matches a worktree path that differs in drive letter case or a trailing separator', async () => {
      const resolved = await resolveSpaceLocatorForNodeControl(
        stateWithSpaces(['C:\\Work\\Repo']),
        createLocatorDeps({
          listWorktreesForWorkspace: async () => [
            { path: 'c:\\Work\\Repo\\', head: null, branch: 'feature/a' },
          ],
        }),
        { kind: 'workerBranch', worker: 'local', branch: 'feature/a' },
      )

      expect(resolved.space.id).toBe('space-0')
    })

    it('matches a worktree path that differs in folder name case on a Windows volume', async () => {
      await expect(
        resolveSpaceLocatorForNodeControl(
          stateWithSpaces(['C:\\Work\\Repo']),
          createLocatorDeps({
            listWorktreesForWorkspace: async () => [
              { path: 'C:\\work\\repo', head: null, branch: 'feature/a' },
            ],
          }),
          { kind: 'workerBranch', worker: 'local', branch: 'feature/a' },
        ),
      ).resolves.toMatchObject({ space: { id: 'space-0' } })
    })

    it('prefers the deepest containing Space whatever its spelling length', async () => {
      const resolved = await resolveSpaceLocatorForNodeControl(
        stateWithSpaces(['/srv/app//////////////', '/srv/app/pkg']),
        createLocatorDeps(),
        { kind: 'workerPath', worker: 'local', path: '/srv/app/pkg/src' },
      )

      expect(resolved.space.id).toBe('space-1')
    })

    it('reports two spellings of one folder as ambiguous', async () => {
      await expect(
        resolveSpaceLocatorForNodeControl(
          stateWithSpaces(['C:\\Repo', 'c:/repo/']),
          createLocatorDeps(),
          { kind: 'workerPath', worker: 'local', path: 'C:\\Repo\\src' },
        ),
      ).rejects.toMatchObject({ code: 'space.ambiguous' })
    })
  })

  // B4: a CLI node.create into a Space whose folder left its Worker's mount fails with the
  // registry reason, before any launch and with no node inserted.
  it('refuses node.create in a remote Space outside its mount before any launch', async () => {
    const { store, getWrites } = createStateStore(
      createAppState({
        workspaces: [
          {
            ...createAppState().workspaces[0],
            spaces: [
              createSpace({
                id: 'space-remote',
                directoryPath: '/srv/elsewhere',
                targetMountId: 'mount-1',
              }),
            ],
          },
        ],
      }),
    )
    const spawnTerminal = vi.fn(async () => {
      throw new Error('unexpected terminal launch')
    })
    const launchAgent = vi.fn(async () => {
      throw new Error('unexpected agent launch')
    })
    const locatorDeps = createLocatorDeps({
      caller: { operationId: 'node.create', authority: null },
      listEndpoints: async () => [localEndpoint, remoteEndpoint],
      listMounts: async () => [
        {
          mountId: 'mount-1',
          projectId: 'project-1',
          name: 'Primary',
          sortOrder: 0,
          endpointId: 'endpoint-1',
          targetId: 'target-1',
          rootPath: '/srv/project',
          rootUri: 'file:///srv/project',
          createdAt: '2026-04-25T00:00:00.000Z',
          updatedAt: '2026-04-25T00:00:00.000Z',
        },
      ],
    })

    for (const input of [
      { kind: 'terminal' as const, data: { profileId: 'default' } },
      { kind: 'agent' as const, data: { prompt: 'hi', provider: 'codex' as const, model: null } },
    ]) {
      await expect(
        createNodeForNodeControl({
          store,
          locatorDeps,
          runtime: { launchAgent, spawnTerminal, killSession: async () => undefined },
          now: ctx.now(),
          input: { ...input, space: { kind: 'spaceId', spaceId: 'space-remote' } } as never,
        }),
      ).rejects.toMatchObject({
        code: 'common.invalid_input',
        details: { reason: 'space_outside_worker_mount' },
      })
    }

    expect(spawnTerminal).not.toHaveBeenCalled()
    expect(launchAgent).not.toHaveBeenCalled()
    expect(getWrites()).toEqual([])
  })

  it('resolves node focus targets without writing app state', async () => {
    const writeAppState = vi.fn(async () => {
      throw new Error('unexpected write')
    })
    const store: NodeControlAppStateStore = {
      readAppState: async () =>
        createAppState({
          workspaces: [
            {
              ...createAppState().workspaces[0],
              spaces: [createSpace({ id: 'space-1', nodeIds: ['node-1'] })],
              nodes: [createNode({ id: 'node-1' })],
            },
          ],
        }),
      readAppStateRevision: async () => 1,
      writeAppState,
    }

    const result = await resolveCanvasFocusTargetForNodeControl({
      store,
      locatorDeps: createLocatorDeps(),
      target: { kind: 'node', nodeId: 'node-1' },
    })

    expect(result).toEqual({
      projectId: 'project-1',
      target: { kind: 'node', nodeId: 'node-1', spaceId: 'space-1' },
    })
    expect(writeAppState).not.toHaveBeenCalled()
  })
})

describe('node control handlers', () => {
  it('rejects generic agent and terminal updates at validation time', async () => {
    const controlSurface = createControlSurface()
    const topology: WorkerTopologyStore = {
      listEndpoints: async () => ({ endpoints: [localEndpoint] }),
      listMounts: async () => ({ mounts: [] as MountDto[] }),
    } as WorkerTopologyStore
    registerNodeControlHandlers(controlSurface, {
      topology,
      getPersistenceStore: async () => {
        throw new Error('unexpected persistence access')
      },
    })

    const results = await Promise.all(
      ['agent', 'terminal'].map(kind =>
        controlSurface.invoke(ctx, {
          kind: 'command',
          id: 'node.update',
          payload: { kind, nodeId: 'node-1', title: 'Lead', data: { prompt: 'forbidden' } },
        }),
      ),
    )

    for (const result of results) {
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error.code).toBe('common.invalid_input')
      }
    }
  })

  it('persists launched agent runtime metadata from the session owner', async () => {
    const controlSurface = createControlSurface()
    const { store, getState } = createStateStore(createAppState())
    const launchAgent = vi.fn(async () => ({
      sessionId: 'agent-session-1',
      provider: 'codex' as const,
      startedAt: '2026-04-25T00:00:00.000Z',
      executionContext: {
        workingDirectory: '/repo',
      },
      profileId: null,
      runtimeKind: 'windows' as const,
      resumeSessionId: null,
      effectiveModel: 'gpt-5.4',
      command: 'cmd.exe',
      args: ['/d', '/c', 'codex.cmd'],
    }))
    const topology: WorkerTopologyStore = {
      listEndpoints: async () => ({ endpoints: [localEndpoint] }),
      listMounts: async () => ({ mounts: [] as MountDto[] }),
    } as WorkerTopologyStore

    controlSurface.register('session.launchAgent', {
      kind: 'command',
      validate: payload => payload,
      handle: launchAgent,
      defaultErrorCode: 'agent.launch_failed',
    })
    registerNodeControlHandlers(controlSurface, {
      topology,
      getPersistenceStore: async () => store as never,
    })

    const result = await controlSurface.invoke(ctx, {
      kind: 'command',
      id: 'node.create',
      payload: {
        kind: 'agent',
        space: { kind: 'spaceId', spaceId: 'space-1' },
        data: {
          prompt: '',
          provider: 'codex',
          model: null,
        },
      },
    })

    expect(result.ok).toBe(true)
    if (!result.ok) {
      return
    }

    expect(result.value.node).toMatchObject({
      kind: 'agent',
      sessionId: 'agent-session-1',
    })
    expect(getState().workspaces[0].nodes[0]).toMatchObject({
      sessionId: 'agent-session-1',
      profileId: null,
      runtimeKind: 'windows',
    })
    expect(launchAgent).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        spaceId: 'space-1',
        provider: 'codex',
      }),
    )
  })
})

it('returns the same task data.status through list and get while keeping session status separate', async () => {
  const { listNodesForNodeControl, getNodeForNodeControl } =
    await import('../../../src/contexts/workspace/application/nodeControl/nodeControlUseCases')
  const state = createAppState()
  state.workspaces[0].nodes = [
    createNode({
      id: 'task',
      kind: 'task',
      task: { requirement: 'Fix', status: 'doing', priority: 'high', tags: ['a'] },
    }),
    createNode({ id: 'agent', kind: 'agent', status: 'running', sessionId: 'session' }),
    createNode({ id: 'note', kind: 'note', task: { text: 'Release plan\nprivate text' } }),
    createNode({ id: 'web', kind: 'website', task: { url: 'https://example.com', pinned: true } }),
  ]
  state.workspaces[0].spaces[0].nodeIds = ['task', 'agent', 'note', 'web']
  const { store } = createStateStore(state)
  const list = await listNodesForNodeControl({ store, locatorDeps: createLocatorDeps(), input: {} })
  const get = await getNodeForNodeControl({ store, input: { nodeId: 'task' } })
  expect(list.nodes[0].data).toMatchObject({ status: 'doing', priority: 'high', tags: ['a'] })
  expect(get.node.data).toMatchObject(list.nodes[0].data!)
  expect(list.nodes[1]).toMatchObject({ status: 'running', data: { kind: 'agent' } })
  // A note is listed by its first line and its size; the rest of its text never is.
  expect(list.nodes[2].data).toEqual({ kind: 'note', preview: 'Release plan', chars: 25 })
  expect(list.nodes[3].data).toEqual({
    kind: 'website',
    url: 'https://example.com',
    pinned: true,
    sessionMode: 'shared',
  })
  expect(JSON.stringify(list)).not.toContain('private text')
})
