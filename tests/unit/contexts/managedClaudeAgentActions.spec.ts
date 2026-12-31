// @vitest-environment happy-dom
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { installAgentSpawnOwner } from '../../../src/app/main/controlSurface/agentSpawnContext'
import { AgentSpawnAdmissionOwner } from '../../../src/contexts/workspace/application/nodeSpawn/AgentSpawnAdmissionOwner'
import type { NodeControlAppStateStore } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import type { ResolvedNodeCreationTarget } from '../../../src/contexts/workspace/application/nodeControl/nodeCreationTarget'
import { beforeEach, describe, it, expect, vi } from 'vitest'
import {
  runRoleNodeAction,
  type RoleRunActionContext,
} from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useRoleActions.run'
import { runTaskAgentAction } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useTaskActions.agentSession.run'
import type { TaskActionContext } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useTaskActions.agentSession.shared'
import type { WorkspaceSpaceState } from '../../../src/contexts/workspace/presentation/renderer/types'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import { createStoreBackedChannels } from '../../support/workspaceCanvasStoreHarness'
import { readManagedClaudeExecutionContext } from '../../../src/contexts/workspace/presentation/renderer/utils/managedClaudeLifecycle'
import {
  launchWorkspaceAgentSession,
  resolveWorkspaceAgentLaunchBinding,
} from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useWorkspaceAgentLaunch.shared'
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/utils/managedClaudeLifecycle',
  () => ({ readManagedClaudeExecutionContext: vi.fn() }),
)
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useWorkspaceAgentLaunch.shared',
  () => ({
    buildMergedAgentLaunchEnv: () => ({}),
    resolveAgentExecutableOverride: () => null,
    launchWorkspaceAgentSession: vi.fn(),
    resolveWorkspaceAgentLaunchBinding: vi.fn(),
  }),
)
const tuple = { resumeSessionId: 'committed', resumeSessionIdVerified: true }
const receipt = {
  commitRevision: null,
  binding: {
    nodeId: 'new-agent',
    activationId: 'owned',
    runtimeSessionId: 'runtime',
    tuple,
    nodeSeen: false,
    bindingRevision: 0,
    observedRevision: 0,
  },
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(readManagedClaudeExecutionContext).mockResolvedValue({
    executionDirectory: '/repo',
    binding: {
      nodeId: 'agent',
      activationId: 'owned',
      runtimeSessionId: 'runtime',
      tuple,
      nodeSeen: true,
      bindingRevision: 2,
      observedRevision: 2,
    },
  })
  vi.mocked(resolveWorkspaceAgentLaunchBinding).mockResolvedValue({
    mountId: null,
    executionDirectory: '/repo',
  })
})

// The actions read the document and write nodes through the node store, which takes the flush on
// the write: the nodes are seeded into the store, and `onRequestPersistFlush` counts the flushes
// that the writes ask for.
function storeContext(
  nodes: unknown[],
  onRequestPersistFlush = vi.fn(),
  spaces: WorkspaceSpaceState[] = [],
) {
  const channels = createStoreBackedChannels({
    workspaceId: 'workspace',
    nodes: nodes as never,
    spaces,
    onFlush: onRequestPersistFlush,
  })
  return {
    nodesRef: channels.nodesRef,
    readDocument: channels.readDocument,
    // The plain run functions take the writer as `updateNodes` (S7, PRs 6 and 7).
    updateNodes: channels.setNodes,
    onRequestPersistFlush,
  }
}
type StoreContext = ReturnType<typeof storeContext>
function taskContext(spaces?: WorkspaceSpaceState[]): TaskActionContext & StoreContext {
  const context = {
    ...storeContext(
      [
        {
          id: 'task',
          position: { x: 0, y: 0 },
          data: {
            kind: 'task',
            title: 'Task',
            width: 300,
            height: 200,
            task: { requirement: 'Next task', linkedAgentNodeId: 'agent' },
          },
        },
        {
          id: 'agent',
          data: {
            kind: 'agent',
            title: 'Agent',
            agent: {
              provider: 'claude-code',
              prompt: 'Previous task',
              executionDirectory: '/repo',
              expectedDirectory: '/repo',
              directoryMode: 'workspace',
              ...tuple,
            },
          },
        },
      ],
      undefined,
      spaces,
    ),
    workspaceId: 'workspace',
    workspacePath: '/repo',
    agentSettings: DEFAULT_AGENT_SETTINGS,
    updateCanvasDocument: vi.fn(),
    updateSpaces: vi.fn(),
    launchAgentInNode: vi.fn(async () => {}),
    buildAgentNodeTitle: () => 'Agent',
    t: (key: string) => key,
  } as unknown as TaskActionContext & StoreContext
  return context
}
const REMOVED_BINDING_CHANNELS = ['spacesRef', 'onSpacesChange', 'onRequestPersistFlush']

function bindingCalls() {
  return vi.mocked(resolveWorkspaceAgentLaunchBinding).mock.calls.map(([options]) => options)
}

describe('managed Claude task and role actions', () => {
  it('the task run gives the binding its writer, and none of the old channels, unless the run is owned', async () => {
    vi.mocked(readManagedClaudeExecutionContext).mockResolvedValue(null)
    const context = taskContext()
    await runTaskAgentAction('task', context)
    const [first] = bindingCalls()
    expect(first.updateSpaces).toBe(context.updateSpaces)
    for (const channel of REMOVED_BINDING_CHANNELS) {
      expect(first).not.toHaveProperty(channel)
    }
  })

  it('the owned task run passes the binding no writer', async () => {
    const context = taskContext()
    await runTaskAgentAction('task', context)
    const [first] = bindingCalls()
    expect(first).toHaveProperty('updateSpaces', undefined)
    for (const channel of REMOVED_BINDING_CHANNELS) {
      expect(first).not.toHaveProperty(channel)
    }
  })

  it('the task run retry gives the binding its writer', async () => {
    vi.mocked(readManagedClaudeExecutionContext).mockResolvedValue(null)
    const context = taskContext()
    context.nodesRef.current[0].data.task!.linkedAgentNodeId = null
    vi.mocked(launchWorkspaceAgentSession).mockImplementationOnce(async options => {
      await options.retryResolveMountBinding?.('mount-failed')
      return {
        sessionId: 'runtime',
        resumeSessionId: null,
        profileId: null,
        effectiveModel: null,
        executionDirectory: '/repo',
      } as never
    })
    context.createNodeForSession = vi.fn(async () => null)
    await runTaskAgentAction('task', context)
    const calls = bindingCalls()
    expect(calls).toHaveLength(2)
    for (const call of calls) {
      expect(call.updateSpaces).toBe(context.updateSpaces)
      for (const channel of REMOVED_BINDING_CHANNELS) {
        expect(call).not.toHaveProperty(channel)
      }
    }
  })

  it('the role run gives both binding calls its writer and none of the old channels', async () => {
    const context = {
      workspaceId: 'workspace',
      workspacePath: '/repo',
      agentSettings: DEFAULT_AGENT_SETTINGS,
      ...storeContext([
        {
          id: 'role-node',
          position: { x: 0, y: 0 },
          data: {
            kind: 'role',
            width: 300,
            role: { roleId: 'reviewer', input: '', selectedProvider: 'codex' },
          },
        },
      ]),
      projectRoles: [
        { id: 'reviewer', name: 'Reviewer', promptTemplate: 'Review the task', outputFormat: '' },
      ],
      createNodeForSession: vi.fn(async () => null),
      appendRoleRunRecord: vi.fn(),
      updateCanvasDocument: vi.fn(),
      updateSpaces: vi.fn(),
      updateRoleInput: vi.fn(),
      buildAgentNodeTitle: () => 'Reviewer',
      t: (key: string) => key,
    } as unknown as RoleRunActionContext
    vi.mocked(launchWorkspaceAgentSession).mockImplementationOnce(async options => {
      await options.retryResolveMountBinding?.('mount-failed')
      return {
        sessionId: 'runtime',
        resumeSessionId: null,
        profileId: null,
        effectiveModel: null,
        executionDirectory: '/repo',
      } as never
    })
    await runRoleNodeAction('role-node', undefined, context)
    const calls = bindingCalls()
    expect(calls).toHaveLength(2)
    for (const call of calls) {
      expect(call.updateSpaces).toBe(context.updateSpaces)
      for (const channel of REMOVED_BINDING_CHANNELS) {
        expect(call).not.toHaveProperty(channel)
      }
    }
  })

  // The binding flushes inside its own write. A flush of the caller's own between the binding and
  // the node add would be a second one for the same repair.
  it('the role run requests no flush of its own between the binding and the node add', async () => {
    vi.mocked(resolveWorkspaceAgentLaunchBinding).mockResolvedValue({
      mountId: 'mount-repaired',
      executionDirectory: '/repo',
    })
    vi.mocked(launchWorkspaceAgentSession).mockResolvedValue({
      sessionId: 'runtime',
      resumeSessionId: null,
      profileId: null,
      effectiveModel: null,
      executionDirectory: '/repo',
    } as never)
    const onRequestPersistFlush = vi.fn()
    const flushesAtNodeAdd: number[] = []
    const context = {
      workspaceId: 'workspace',
      workspacePath: '/repo',
      agentSettings: DEFAULT_AGENT_SETTINGS,
      ...storeContext(
        [
          {
            id: 'role-node',
            position: { x: 0, y: 0 },
            data: {
              kind: 'role',
              width: 300,
              role: { roleId: 'reviewer', input: '', selectedProvider: 'codex' },
            },
          },
        ],
        onRequestPersistFlush,
      ),
      projectRoles: [
        { id: 'reviewer', name: 'Reviewer', promptTemplate: 'Review the task', outputFormat: '' },
      ],
      createNodeForSession: vi.fn(async () => {
        flushesAtNodeAdd.push(onRequestPersistFlush.mock.calls.length)
        return null
      }),
      appendRoleRunRecord: vi.fn(),
      updateCanvasDocument: vi.fn(),
      updateSpaces: vi.fn(),
      updateRoleInput: vi.fn(),
      buildAgentNodeTitle: () => 'Reviewer',
      t: (key: string) => key,
    } as unknown as RoleRunActionContext
    await runRoleNodeAction('role-node', undefined, context)
    expect(flushesAtNodeAdd).toEqual([0])
  })

  it('the task resume gives both binding calls its writer and none of the old channels', async () => {
    const { resumeTaskAgentSessionAction } =
      await import('../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useTaskActions.agentSession.resume')
    const context = taskContext()
    const task = context.nodesRef.current[0]
    task.data.task = {
      ...task.data.task!,
      linkedAgentNodeId: null,
      agentSessions: [
        {
          id: 'history',
          provider: 'claude-code',
          prompt: 'Resume saved task',
          model: null,
          boundDirectory: '/repo/recorded',
          resumeSessionId: 'cached-a',
          resumeSessionIdVerified: true,
        } as never,
      ],
    }
    context.terminalDisplayMetrics = { fontSize: 13 }
    context.createNodeForSession = vi.fn(async () => null)
    vi.mocked(launchWorkspaceAgentSession).mockImplementationOnce(async options => {
      await options.retryResolveMountBinding?.('mount-failed')
      return {
        sessionId: 'runtime',
        resumeSessionId: null,
        profileId: null,
        effectiveModel: null,
        executionDirectory: '/repo',
      } as never
    })
    await resumeTaskAgentSessionAction('task', 'history', context)
    const calls = bindingCalls()
    expect(calls).toHaveLength(2)
    for (const call of calls) {
      expect(call.updateSpaces).toBe(context.updateSpaces)
      // The folder of the record decides, not the one the task has now.
      expect(call.previousRun).toEqual({ directory: '/repo/recorded' })
      for (const channel of REMOVED_BINDING_CHANNELS) {
        expect(call).not.toHaveProperty(channel)
      }
    }
  })

  it('task reuse preserves its committed tuple and directory before a failing launch', async () => {
    const context = taskContext()
    vi.mocked(context.launchAgentInNode).mockRejectedValueOnce(new Error('preparation failed'))
    await expect(runTaskAgentAction('task', context)).rejects.toThrow('preparation failed')
    expect(context.nodesRef.current[1].data.agent).toMatchObject({
      ...tuple,
      executionDirectory: '/repo',
      prompt: 'Previous task',
    })
    expect(context.onRequestPersistFlush).toHaveBeenCalledTimes(1)
  })
  it.each(['claude-code', 'codex'] as const)(
    'prepares unowned %s task reuse without clearing a Claude target before dispatch',
    async provider => {
      vi.mocked(readManagedClaudeExecutionContext).mockResolvedValue(null)
      const context = taskContext()
      const agent = context.nodesRef.current[1].data.agent!
      agent.provider = provider
      const original = {
        resumeSessionId: agent.resumeSessionId,
        resumeSessionIdVerified: agent.resumeSessionIdVerified,
      }
      vi.mocked(context.launchAgentInNode).mockImplementation(async () => {
        expect(context.nodesRef.current[1].data.agent).toMatchObject({
          ...(provider === 'claude-code'
            ? original
            : { resumeSessionId: null, resumeSessionIdVerified: false }),
          prompt: provider === 'claude-code' ? 'Previous task' : 'Next task',
          launchMode: 'new',
        })
      })
      await runTaskAgentAction('task', context)
      expect(context.launchAgentInNode).toHaveBeenCalledExactlyOnceWith('agent', 'new', {
        prompt: 'Next task',
        executionDirectory: '/repo',
        expectedDirectory: '/repo',
      })
    },
  )
  it.each(['workspace', 'custom'] as const)(
    'keeps the stored Claude prompt and directory when %s task reuse fails',
    async directoryMode => {
      vi.mocked(readManagedClaudeExecutionContext).mockResolvedValue(null)
      vi.mocked(resolveWorkspaceAgentLaunchBinding).mockResolvedValue({
        mountId: null,
        executionDirectory: '/moved-task',
      })
      const context = taskContext()
      Object.assign(context.nodesRef.current[1].data.agent!, { directoryMode, prompt: '' })
      vi.mocked(context.launchAgentInNode).mockImplementation(async (_nodeId, _mode, request) => {
        const directory = directoryMode === 'workspace' ? '/moved-task' : '/repo'
        expect(request).toEqual({
          prompt: 'Next task',
          executionDirectory: directory,
          expectedDirectory: directory,
          // In another folder it starts where the task is, not where the window ran before.
          ...(directoryMode === 'workspace' ? { workerBinding: null } : {}),
        })
        throw new Error('launch failed')
      })
      await expect(runTaskAgentAction('task', context)).rejects.toThrow('launch failed')
      expect(context.nodesRef.current[1].data.agent).toMatchObject({
        ...tuple,
        prompt: '',
        executionDirectory: '/repo',
        expectedDirectory: '/repo',
      })
    },
  )
  // The same folder can be on two computers: the Space of the task decides, as for a new agent.
  it('starts a reused agent where the Space of the task is, not where it ran before', async () => {
    vi.mocked(readManagedClaudeExecutionContext).mockResolvedValue(null)
    const context = taskContext([
      {
        id: 'space-1',
        name: 'Space',
        directoryPath: '/repo',
        targetMountId: 'worker',
        labelColor: null,
        nodeIds: ['task', 'agent'],
        rect: null,
      },
    ])
    await runTaskAgentAction('task', context)
    expect(context.launchAgentInNode).toHaveBeenCalledExactlyOnceWith('agent', 'new', {
      prompt: 'Next task',
      executionDirectory: '/repo',
      expectedDirectory: '/repo',
      workerBinding: null,
    })
  })
  it('refuses task reuse in a different directory before flush or launch', async () => {
    const context = taskContext()
    vi.mocked(resolveWorkspaceAgentLaunchBinding).mockResolvedValue({
      mountId: null,
      executionDirectory: '/other',
    })
    await runTaskAgentAction('task', context)
    expect(context.onRequestPersistFlush).not.toHaveBeenCalled()
    expect(context.launchAgentInNode).not.toHaveBeenCalled()
    expect(context.nodesRef.current[1].data.agent).toMatchObject({
      ...tuple,
      executionDirectory: '/repo',
    })
  })
  it('task Run relaunches through user authority when its grant tree is full', async () => {
    const surface = createControlSurface()
    const rows = new Map(
      Array.from(
        { length: 6 },
        (_, i) =>
          [
            'child' + i,
            { nodeId: 'child' + i, spawnedBy: 'root', rootNodeId: 'root', lineageDepth: 2 },
          ] as const,
      ),
    )
    const owner = new AgentSpawnAdmissionOwner({
      snapshot: () => ({
        revision: 0,
        bindings: [...rows.keys()].map(nodeId => ({
          nodeId,
          sessionId: nodeId,
          runtimeOwner: 'local' as const,
          state: 'running' as const,
        })),
      }),
      isCurrent: () => true,
    })
    installAgentSpawnOwner(surface, owner)
    const store = {
      readAppStateRevision: async () => 0,
      readAppState: async () => ({
        workspaces: [
          {
            nodes: [
              { id: 'root', kind: 'agent', sessionId: 'root-session' },
              ...[...rows.keys()].map(id => ({ id, kind: 'agent', sessionId: id })),
            ],
          },
        ],
      }),
      nodeLineage: { readMany: async () => rows, readAll: async () => rows },
      commitCreatedNodeState: vi.fn(),
    } as unknown as NodeControlAppStateStore
    await expect(
      owner.runCreation(
        store,
        {
          authority: { grantId: 'g', nodeId: 'root', sessionId: 'root-session' },
          nodeId: 'seventh',
          kind: 'agent',
          assertActive: () => {},
          target: {
            endpoint: { kind: 'local', endpointId: 'local' },
            workspace: { id: 'workspace' },
            workingDirectory: '/repo',
          } as ResolvedNodeCreationTarget,
        },
        async () => {},
      ),
    ).rejects.toMatchObject({ code: 'agent.spawn_concurrency_limit' })
    const spawn = vi.fn(() => ({ sessionId: 'user-relaunch' }))
    surface.register('session.launchAgent', {
      kind: 'command',
      validate: value => value,
      handle: spawn,
      defaultErrorCode: 'agent.launch_failed',
    })
    const context = taskContext()
    vi.mocked(context.launchAgentInNode).mockImplementation(async () => {
      expect(
        await surface.invoke(
          { now: () => new Date() },
          {
            kind: 'command',
            id: 'session.launchAgent',
            payload: { cwd: '/repo', prompt: 'Next task' },
          },
        ),
      ).toMatchObject({ ok: true })
    })
    await runTaskAgentAction('task', context)
    expect(spawn).toHaveBeenCalledOnce()
    expect(context.launchAgentInNode).toHaveBeenCalledOnce()
  })
  it('role launch uses one fresh agent identity and retains role provenance', async () => {
    vi.mocked(launchWorkspaceAgentSession).mockResolvedValue({
      sessionId: 'runtime',
      managedClaudeLifecycle: receipt,
      resumeSessionId: 'committed',
      profileId: null,
      runtimeKind: 'posix',
      effectiveModel: null,
      executionDirectory: '/repo',
      workerBinding: { endpointId: 'local', mountId: null },
    })
    const createNodeForSession = vi.fn(async input => ({
      id: input.nodeId,
      data: { width: 600, height: 400 },
      position: { x: 400, y: 0 },
    }))
    const context = {
      workspaceId: 'workspace',
      workspacePath: '/repo',
      agentSettings: DEFAULT_AGENT_SETTINGS,
      ...storeContext([
        {
          id: 'role-node',
          position: { x: 0, y: 0 },
          data: {
            kind: 'role',
            width: 300,
            role: { roleId: 'reviewer', input: '', selectedProvider: 'claude-code' },
          },
        },
      ]),
      projectRoles: [
        { id: 'reviewer', name: 'Reviewer', promptTemplate: 'Review the task', outputFormat: '' },
      ],
      createNodeForSession,
      appendRoleRunRecord: vi.fn(),
      updateCanvasDocument: vi.fn(),
      updateSpaces: vi.fn(),
      updateRoleInput: vi.fn(),
      buildAgentNodeTitle: () => 'Reviewer',
      t: (key: string) => key,
    } as unknown as RoleRunActionContext
    await runRoleNodeAction('role-node', undefined, context)
    const launchInput = vi.mocked(launchWorkspaceAgentSession).mock.calls[0][0]
    expect(launchInput.canvasNodeId).not.toBe('role-node')
    expect(createNodeForSession).toHaveBeenCalledWith(
      expect.objectContaining({
        nodeId: launchInput.canvasNodeId,
        managedClaudeLifecycle: receipt,
      }),
    )
    expect(context.appendRoleRunRecord).toHaveBeenCalledWith(
      'role-node',
      expect.objectContaining({
        linkedAgentNodeId: launchInput.canvasNodeId,
        record: expect.objectContaining({ agentNodeId: launchInput.canvasNodeId }),
      }),
    )
  })
})

it('task history records the effective committed tuple returned by a managed resume', async () => {
  const { resumeTaskAgentSessionAction } =
    await import('../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useTaskActions.agentSession.resume')
  const context = taskContext()
  const task = context.nodesRef.current[0]
  task.position = { x: 0, y: 0 }
  task.data.width = 300
  task.data.task = {
    ...task.data.task!,
    linkedAgentNodeId: null,
    agentSessions: [
      {
        id: 'history',
        provider: 'claude-code',
        prompt: 'Resume saved task',
        model: null,
        boundDirectory: '/repo',
        resumeSessionId: 'cached-a',
        resumeSessionIdVerified: true,
      } as never,
    ],
  }
  context.terminalDisplayMetrics = { fontSize: 13 }
  const binding = {
    nodeId: 'new-agent',
    activationId: 'activated',
    runtimeSessionId: 'runtime',
    tuple,
    nodeSeen: false,
    bindingRevision: 0,
    observedRevision: 0,
  }
  vi.mocked(launchWorkspaceAgentSession).mockResolvedValue({
    sessionId: 'runtime',
    resumeSessionId: tuple.resumeSessionId,
    profileId: null,
    runtimeKind: 'posix',
    effectiveModel: null,
    executionDirectory: '/repo',
    workerBinding: { endpointId: 'local', mountId: null },
    managedClaudeLifecycle: { binding, commitRevision: null },
  })
  context.createNodeForSession = vi.fn(async input => ({
    id: input.nodeId!,
    position: { x: 0, y: 0 },
    data: { ...task.data, kind: 'agent', agent: input.agent!, task: null },
  }))
  await resumeTaskAgentSessionAction('task', 'history', context)
  expect(context.createNodeForSession).toHaveBeenCalledWith(
    expect.objectContaining({
      agent: expect.objectContaining(tuple),
      managedClaudeLifecycle: { binding, commitRevision: null },
    }),
  )
  expect(context.nodesRef.current[0].data.task?.agentSessions?.[0]).toMatchObject(tuple)
})

it('carries the task launch receipt into new-node placement', async () => {
  const context = taskContext()
  context.nodesRef.current[0].data.task!.linkedAgentNodeId = null
  context.createNodeForSession = vi.fn(async () => null)
  vi.mocked(launchWorkspaceAgentSession).mockResolvedValue({
    sessionId: 'runtime',
    resumeSessionId: 'committed',
    profileId: null,
    effectiveModel: null,
    executionDirectory: '/repo',
    managedClaudeLifecycle: receipt,
  })
  await runTaskAgentAction('task', context)
  expect(context.createNodeForSession).toHaveBeenCalledWith(
    expect.objectContaining({ managedClaudeLifecycle: receipt }),
  )
})
