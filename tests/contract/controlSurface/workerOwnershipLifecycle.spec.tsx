import { act } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { checkPreparationInterleaving } from '../../support/managedClaudePreparationInterleaving'
import { rendererLifecycleFixture } from '../../support/managedClaudeRendererLifecycle'
import { compatibilityFixture } from '../../unit/contexts/managedClaudeLaunchCompatibility.helpers'
import { admitManagedClaudeLaunch } from '../../../src/app/main/controlSurface/managedClaudeLaunchRuntime'
import { registerSessionPrepareOrReviveHandler } from '../../../src/app/main/controlSurface/handlers/sessionPrepareOrReviveHandler'
import { runTaskAgentAction } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useTaskActions.agentSession.run'
import type { TaskActionContext } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useTaskActions.agentSession.shared'
import { launchWorkspaceAgentSession } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useWorkspaceAgentLaunch.shared'
import { prepareWorkspaceRuntimeNodes } from '../../../src/app/renderer/shell/hooks/useHydrateAppState.helpers'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import { ensurePersistedWorkspace } from '../../../src/contexts/workspace/presentation/renderer/utils/persistence/ensure'
import { createAppError } from '../../../src/shared/errors/appError'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import type { PtyStreamHub } from '../../../src/app/main/controlSurface/ptyStream/ptyStreamHub'
import { invokeBrowserControlSurface } from '../../../src/app/renderer/browser/browserControlSurface'
import { createBrowserAgentApi } from '../../../src/app/renderer/browser/browserOpenCoveApi.agent'
import { toAppErrorDescriptor } from '../../../src/shared/errors/appError'
import { isPublicationBlocked } from '../../../src/contexts/workspace/presentation/renderer/utils/persistence/publicationState'

const originalApi = window.opencoveApi,
  originalState = useAppStore.getState()
afterEach(() => {
  vi.unstubAllGlobals()
  window.opencoveApi = originalApi
  useAppStore.setState(originalState, true)
})
const clients = ['Desktop', 'Web'] as const
const profiles = ['empty', 'unowned', 'owned'] as const
const actions = ['creation', 'relaunch', 'switch', 'task-reuse', 'cold-prepare'] as const
it.each(
  clients.flatMap(client => (['mount', 'fallback'] as const).map(phase => ({ client, phase }))),
)(
  'fences cold prepare at $phase with a concurrent launch, client=$client',
  checkPreparationInterleaving,
)
// The version check at the connection has answered for the Worker. 0.10.0 may drop the marks.
it.each(
  profiles.flatMap(profile =>
    clients.flatMap(client => actions.map(action => ({ profile, client, action }))),
  ),
)(
  'gives the $profile window one binding on $action from $client, without asking what the Worker supports',
  async ({ profile, client, action }) => {
    const persisted = profile !== 'empty' && action !== 'creation'
    const f = rendererLifecycleFixture(false, persisted)
    const worker = compatibilityFixture({ persisted })
    worker.spawn.mockImplementation(async () => {
      await admitManagedClaudeLaunch('claude-code', '/repo')
      return {
        sessionId: 'replacement',
        provider: 'claude-code',
        resumeSessionId: 'new',
        executionContext: { endpoint: { kind: 'local' } },
      }
    })
    if (profile === 'owned' && action !== 'creation') {
      await worker.store.activateManagedClaudeRuntime({
        nodeId: 'agent',
        activationId: 'old',
        runtimeSessionId: null,
        tuple: { resumeSessionId: 'cached', resumeSessionIdVerified: true },
      })
      worker.store.activateManagedClaudeRuntime.mockClear()
    }
    registerSessionPrepareOrReviveHandler(worker.surface, {
      getPersistenceStore: worker.getPersistenceStore,
      terminalRecoverySpawnAdmission: worker.admission.terminalSpawnAdmission,
      ptyStreamHub: { isSessionActive: () => false } as unknown as PtyStreamHub,
      ptyRuntime: {
        waitForShellReady: vi.fn(),
        write: vi.fn(),
        onData: vi.fn(),
        onExit: vi.fn(),
        onMetadata: vi.fn(),
        kill: vi.fn(),
      },
    })
    const baseInvoke = f.invoke.getMockImplementation()!
    const calls: string[] = []
    f.invoke.mockImplementation(async request => {
      calls.push(request.id)
      const wire = request
      if (wire.id === 'node.managedClaudeBinding') {
        return {
          managedClaudeBinding: worker.store.observeManagedClaudeNode('agent').binding,
          retired: false,
          executionDirectory: '/repo',
        }
      }
      if (wire.id === 'session.prepareOrRevive') {
        const result = await worker.surface.invoke(
          { now: () => new Date(), capabilities: {}, clientFeatures: wire.clientFeatures } as never,
          wire,
        )
        if (!result.ok) {
          throw createAppError(result.error)
        }
        return result.value
      }
      if (wire.id === 'session.launchAgent') {
        return launch(wire.payload)
      }
      return baseInvoke(wire)
    })
    const launch = async (request: object) => {
      calls.push('launch')
      // The real owner and activation: an intent that is not sent has a durable effect.
      const result = await worker.launch(request)
      if (!result.ok) {
        throw createAppError(result.error)
      }
      return { ...f.response, ...(result.value as object) }
    }
    f.launch.mockImplementation(launch)
    if (client === 'Web') {
      vi.stubGlobal(
        'fetch',
        vi.fn(async (_url, options) => {
          try {
            const value = await f.invoke(JSON.parse(String(options?.body)))
            return new Response(
              JSON.stringify({ __opencoveControlEnvelope: true, ok: true, value }),
            )
          } catch (error) {
            return new Response(
              JSON.stringify({
                __opencoveControlEnvelope: true,
                ok: false,
                error: toAppErrorDescriptor(error),
              }),
            )
          }
        }),
      )
      window.opencoveApi = {
        ...window.opencoveApi,
        controlSurface: { invoke: invokeBrowserControlSurface },
        agent: createBrowserAgentApi(),
      }
    }
    // The flush rides on the node write that follows it; the spy sees it as the node store does.
    const persistFlush = vi.fn()
    const taskContext = {
      readDocument: f.readDocument,
      updateNodes: ((updater, options) => {
        if (options?.flush) {
          persistFlush()
        }
        f.setNodes(updater, options)
      }) as TaskActionContext['updateNodes'],
      workspaceId: 'workspace',
      workspacePath: '/repo',
      agentSettings: DEFAULT_AGENT_SETTINGS,
      updateCanvasDocument: vi.fn(),
      updateSpaces: vi.fn(),
      buildAgentNodeTitle: () => 'Agent',
      launchAgentInNode: f.result.current.launchAgentInNode,
      t: (key: string) => key,
    } as unknown as TaskActionContext
    try {
      await act(async () => {
        if (action === 'creation') {
          await launchWorkspaceAgentSession({
            canvasNodeId: 'agent',
            workspaceId: 'workspace',
            mountId: null,
            workspacePath: '/repo',
            executionDirectory: '/repo',
            prompt: 'Review',
            provider: 'claude-code',
            mode: 'new',
            model: null,
            mergedEnv: {},
            agentSettings: DEFAULT_AGENT_SETTINGS,
            launchGeometry: { terminalGeometry: { cols: 80, rows: 24 } },
          })
        } else if (action === 'relaunch') {
          await f.result.current.launchAgentInNode('agent', 'new')
        } else if (action === 'switch') {
          await f.result.current.switchAgentNodeSession('agent', {
            provider: 'claude-code',
            sessionId: 'selected',
            cwd: '/repo',
          } as never)
        } else if (action === 'task-reuse') {
          f.nodesRef.current.push({
            id: 'task',
            position: { x: 0, y: 0 },
            data: {
              ...f.nodesRef.current[0].data,
              kind: 'task',
              agent: null,
              task: { requirement: 'Next task', linkedAgentNodeId: 'agent' } as never,
            },
          })
          await runTaskAgentAction('task', taskContext)
        } else {
          const prepared = await prepareWorkspaceRuntimeNodes({
            workspace: ensurePersistedWorkspace(worker.state.workspaces[0])!,
            agentSettings: DEFAULT_AGENT_SETTINGS,
          })
          if (profile === 'empty') {
            expect(prepared).toEqual([])
          }
        }
      })
      if (profile === 'empty' && action === 'cold-prepare') {
        expect(calls).toEqual([])
        expect(worker.spawn).not.toHaveBeenCalled()
        expect(worker.store.activateManagedClaudeRuntime).not.toHaveBeenCalled()
      } else {
        expect(calls).not.toContain('system.capabilities')
        expect(calls).not.toContain('system.operations')
        expect(worker.spawn).toHaveBeenCalledOnce()
        expect(worker.store.activateManagedClaudeRuntime).toHaveBeenCalledOnce()
        expect(f.nodesRef.current.map(node => node.data.lastError ?? null)).toEqual(
          f.nodesRef.current.map(() => null),
        )
      }
    } finally {
      f.unmount()
      worker.runtime.dispose()
    }
  },
)

// A Worker of 0.6.0 or 0.7.0 with OPENCOVE_MANAGED_CLAUDE_BINDINGS=0 answers like this.
it.each(['relaunch', 'cold-prepare'] as const)(
  'says that an older Worker has paused its Claude updates, on %s',
  async action => {
    const f = rendererLifecycleFixture(false, true)
    const baseInvoke = f.invoke.getMockImplementation()!
    const refuse = () => {
      throw createAppError('agent.managed_launch_rejected', {
        details: { nodeId: 'agent', reason: 'writesDisabled' },
      })
    }
    f.launch.mockImplementation(async () => refuse())
    f.invoke.mockImplementation(async request => {
      if (request.id === 'node.managedClaudeBinding') {
        const tuple = { resumeSessionId: 'cached', resumeSessionIdVerified: true }
        return {
          managedClaudeBinding: { nodeId: 'agent', activationId: 'owned', tuple },
          retired: false,
          executionDirectory: '/repo',
        }
      }
      return request.id === 'session.prepareOrRevive' ? refuse() : baseInvoke(request)
    })
    try {
      let lastError: string | null | undefined
      await act(async () => {
        if (action === 'relaunch') {
          await f.result.current.launchAgentInNode('agent', 'new')
          lastError = f.nodesRef.current[0].data.lastError
        } else {
          const state = compatibilityFixture().state
          const nodes = await prepareWorkspaceRuntimeNodes({
            workspace: ensurePersistedWorkspace(state.workspaces[0])!,
            agentSettings: DEFAULT_AGENT_SETTINGS,
          })
          lastError = nodes[0].data.lastError
        }
      })
      expect(lastError).toContain('paused')
      expect(window.opencoveApi.pty.kill).not.toHaveBeenCalled()
      expect(useAppStore.getState().workerConnectionError).toBeNull()
      expect(isPublicationBlocked()).toBe(false)
    } finally {
      f.unmount()
    }
  },
)
