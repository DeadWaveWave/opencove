import type { AgentRunSnapshot } from '../../../../shared/contracts/dto/agentRunState'
import { observedAgentStatusOf } from './nodeControlAgentStatus'
import {
  taskClaimOperation,
  taskReleaseOperation,
} from '../../../../shared/contracts/controlSurface/operations/domains/task'
import { noteAppendOperation } from '../../../../shared/contracts/controlSurface/operations/domains/note'
import { installAgentSpawnOwner } from '../agentSpawnContext'
import {
  canvasArrangeOperation,
  canvasFocusOperation,
} from '../../../../shared/contracts/controlSurface/operations/domains/canvas'
import { registerWebsiteLiveViewIntents } from './websiteLiveViewIntents'
import { registerOperation } from '../registerOperation'
import {
  nodeManagedClaudeBindingOperation,
  nodeResolveCallerSelectorOperation,
  nodeCreateOperation,
  nodeListOperation,
  nodeGetOperation,
  nodeUpdateOperation,
  nodeDeleteOperation,
} from '../../../../shared/contracts/controlSurface/operations/domains/node'
import { nodeMoveOperation } from '../../../../shared/contracts/controlSurface/operations/domains/nodeMove'
import { nodeConvertOperation } from '../../../../shared/contracts/controlSurface/operations/domains/nodeConvert'
import {
  websiteControlOperation,
  websiteNavigateOperation,
} from '../../../../shared/contracts/controlSurface/operations/domains/website'
import type { ControlSurface } from '../controlSurface'
import type { ControlSurfaceContext } from '../types'
import type { PersistenceStore } from '../../../../platform/persistence/sqlite/PersistenceStore'
import type {
  CanvasFocusResult,
  ListGitWorktreesResult,
  SyncEventPayload,
} from '../../../../shared/contracts/dto'
import { createAppError } from '../../../../shared/errors/appError'
import type { WorkerTopologyStore } from '../topology/topologyStore'
import {
  claimTask,
  releaseTask,
  appendNote,
  AgentSpawnAdmissionOwner,
  TerminalReplacements,
  type AgentSpawnRuntimePort,
  resolveCallerParent,
  createNodeForNodeControl,
  getNodeForNodeControl,
  listNodesForNodeControl,
  updateNodeForNodeControl,
  moveNodesForNodeControl,
  convertNodeForNodeControl,
  deleteNodeForNodeControl,
  resolveCanvasFocusTargetForNodeControl,
  arrangeCanvasForNodeControl,
  controlWebsiteForNodeControl,
  navigateWebsiteForNodeControl,
  type SpaceLocatorResolverDeps,
} from '../../../../contexts/workspace/application'
import { toNodeControlStateStore } from './nodeControlStateStore'
import { createRuntimeDeps } from './nodeControlRuntime'
import type { TerminalRunRegistry } from './terminalHandlers'
import { grantMayEndSession } from '../grantTargetGuard'
import { windowIntentCaller } from '../windowIntentCaller'

async function invokeInternal<TResult>(
  controlSurface: ControlSurface,
  ctx: ControlSurfaceContext,
  request: { kind: 'query' | 'command'; id: string; payload: unknown },
): Promise<TResult> {
  const result = await controlSurface.invoke(ctx, request)
  if (!result.ok) {
    throw createAppError(result.error)
  }
  return result.value as TResult
}

/**
 * Builds the resolver for one request: a write resolves for the caller's authority (a grant's own
 * project first, and checked), a read for nobody in particular.
 */
function createLocatorDeps(
  controlSurface: ControlSurface,
  topology: WorkerTopologyStore,
  ctx: ControlSurfaceContext,
  access: { write: string } | 'read',
): SpaceLocatorResolverDeps {
  return {
    caller:
      access === 'read'
        ? { operationId: 'read', authority: null }
        : { operationId: access.write, authority: mutationAuthority(ctx) ?? null },
    listEndpoints: async () => (await topology.listEndpoints()).endpoints,
    listMounts: async projectId => (await topology.listMounts({ projectId })).mounts,
    listWorktreesForMount: async mountId =>
      (
        await invokeInternal<ListGitWorktreesResult>(controlSurface, ctx, {
          kind: 'query',
          id: 'gitWorktree.listWorktreesInMount',
          payload: { mountId },
        })
      ).worktrees,
    listWorktreesForWorkspace: async workspace =>
      (
        await invokeInternal<ListGitWorktreesResult>(controlSurface, ctx, {
          kind: 'query',
          id: 'gitWorktree.listWorktrees',
          payload: { repoPath: workspace.path },
        })
      ).worktrees,
  }
}

/**
 * Records the command a terminal was created with and returns the created result carrying it:
 * the DTO was built before the record existed, so its observation still says `command: null`.
 */
function noteTerminalCommand<
  T extends {
    node: {
      id: string
      kind: string
      sessionId?: string | null
      terminal?: { command: string | null; shell?: string }
    }
  },
>(runs: TerminalRunRegistry | undefined, input: { kind: string; data?: unknown }, created: T): T {
  const command =
    input.data && typeof input.data === 'object' && 'command' in input.data
      ? input.data.command
      : null
  if (
    !runs ||
    created.node.kind !== 'terminal' ||
    !created.node.sessionId ||
    typeof command !== 'string' ||
    !command.trim()
  ) {
    return created
  }
  const data = input.data as { shell?: unknown }
  const shell = typeof data.shell === 'string' && data.shell.trim() ? data.shell : null
  runs.noteCommand(created.node.id, created.node.sessionId, command.trim(), shell)
  const { terminal } = created.node
  const run = { command: command.trim(), ...(shell ? { shell } : {}) }
  return terminal
    ? { ...created, node: { ...created.node, terminal: { ...terminal, ...run } } }
    : created
}

/** A grant's identity for project-scoped writes; the Operator level writes in any project. */
function mutationAuthority(ctx: ControlSurfaceContext) {
  const auth = ctx.requestAuth
  return auth?.kind === 'session-grant'
    ? {
        projectId: auth.grant.projectId,
        nodeId: auth.grant.nodeId,
        anyProject: auth.control?.level === 'operator',
        hostsAgent: auth.control?.hostsAgent,
        personShell: auth.control?.personShell,
      }
    : undefined
}

function queued<T>(queueRef: { current: Promise<void> }, task: () => Promise<T>): Promise<T> {
  const next = queueRef.current.then(task, task)
  queueRef.current = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

export function registerNodeControlHandlers(
  controlSurface: ControlSurface,
  deps: {
    agentSpawnRuntime?: AgentSpawnRuntimePort
    killExactSession?: (sessionId: string) => void | Promise<void>
    topology: WorkerTopologyStore
    getPersistenceStore: () => Promise<PersistenceStore>
    publishSyncEvent?: (payload: SyncEventPayload) => number
    closePluginNode?: (nodeId: string) => Promise<void> | void
    closeWebsiteNode?: (nodeId: string) => Promise<void> | void
    terminalRuns?: TerminalRunRegistry
    /** The Worker's run decision for a session, so Arrange orders a waiting Agent's card first. */
    readAgentRun?: (sessionId: string) => AgentRunSnapshot | null
    websiteLiveViewWindows?: { answerMs: number; outcomeMs: number }
    /** The managed Claude owner's cleanup of a runtime no node references any more. */
    cleanupManagedSession?: (sessionId: string) => Promise<unknown>
  },
): void {
  // Node reads and writes that return node DTOs carry the terminal run record.
  const readStore = async () => ({
    ...toNodeControlStateStore(await deps.getPersistenceStore()),
    observeTerminalRun: deps.terminalRuns?.observe,
  })
  const admission =
    deps.agentSpawnRuntime && deps.killExactSession
      ? new AgentSpawnAdmissionOwner(deps.agentSpawnRuntime)
      : undefined
  if (admission) {
    installAgentSpawnOwner(controlSurface, admission, async () =>
      toNodeControlStateStore(await deps.getPersistenceStore()),
    )
  }
  const mutationQueue = { current: Promise.resolve() }
  // Creations run one at a time (the queue above): the record decides the one restart.
  const replacements = new TerminalReplacements()
  const websiteIntents = registerWebsiteLiveViewIntents(controlSurface, deps)
  const withDeps = async (ctx: ControlSurfaceContext, access: { write: string } | 'read') => ({
    store: await readStore(),
    locatorDeps: createLocatorDeps(controlSurface, deps.topology, ctx, access),
    runtime: createRuntimeDeps(
      controlSurface,
      ctx,
      deps.closeWebsiteNode,
      deps.closePluginNode,
      admission,
      deps.killExactSession,
    ),
  })

  registerOperation(controlSurface, taskClaimOperation, {
    defaultErrorCode: 'persistence.io_failed',
    handle: async (ctx, input) =>
      claimTask({
        store: toNodeControlStateStore(await deps.getPersistenceStore()),
        input,
        now: ctx.now(),
        authority: mutationAuthority(ctx),
        assertActive: ctx.assertActive,
      }),
  })
  registerOperation(controlSurface, taskReleaseOperation, {
    defaultErrorCode: 'persistence.io_failed',
    handle: async (ctx, input) =>
      releaseTask({
        store: toNodeControlStateStore(await deps.getPersistenceStore()),
        input,
        now: ctx.now(),
        authority: mutationAuthority(ctx),
        assertActive: ctx.assertActive,
      }),
  })
  registerOperation(controlSurface, nodeConvertOperation, {
    defaultErrorCode: 'persistence.io_failed',
    handle: async (ctx, input) =>
      convertNodeForNodeControl({
        store: await readStore(),
        input,
        now: ctx.now(),
        authority: mutationAuthority(ctx),
        assertActive: ctx.assertActive,
      }),
  })
  registerOperation(controlSurface, noteAppendOperation, {
    defaultErrorCode: 'persistence.io_failed',
    handle: async (ctx, input) =>
      appendNote({
        store: toNodeControlStateStore(await deps.getPersistenceStore()),
        input,
        authority: mutationAuthority(ctx),
        assertActive: ctx.assertActive,
      }),
  })
  registerOperation(controlSurface, nodeManagedClaudeBindingOperation, {
    defaultErrorCode: 'persistence.unavailable',
    handle: async (_ctx, input) => {
      const store = await deps.getPersistenceStore()
      if (!store.observeManagedClaudeNode) {
        throw createAppError('persistence.unavailable')
      }
      const observed = store.observeManagedClaudeNode(input.nodeId)
      return {
        managedClaudeBinding: observed.binding,
        nodeRuntimeSessionId: observed.nodeRuntimeSessionId ?? null,
        retired: observed.retired,
        executionDirectory: observed.context?.directory ?? null,
      }
    },
  })
  registerOperation(controlSurface, nodeResolveCallerSelectorOperation, {
    defaultErrorCode: 'common.unexpected',
    handle: async (ctx, input) => {
      const caller = ctx.requestAuth?.kind === 'session-grant' ? ctx.requestAuth.grant.nodeId : null
      if (!caller) {
        throw createAppError('node.parent_unavailable', {
          details: { reason: 'caller_identity_required' },
        })
      }
      const store = toNodeControlStateStore(await deps.getPersistenceStore())
      const result = await resolveCallerParent(store, caller, input)
      ctx.assertActive?.()
      return result
    },
  })
  registerOperation(controlSurface, nodeListOperation, {
    defaultErrorCode: 'common.unexpected',
    handle: async (ctx, input) => {
      const { store, locatorDeps } = await withDeps(ctx, 'read')
      return await listNodesForNodeControl({ store, locatorDeps, input })
    },
  })
  registerOperation(controlSurface, nodeGetOperation, {
    defaultErrorCode: 'common.unexpected',
    handle: async (_ctx, input) => {
      const store = await deps.getPersistenceStore()
      const result = await getNodeForNodeControl({
        store: {
          ...toNodeControlStateStore(store),
          observeTerminalRun: deps.terminalRuns?.observe,
        },
        input,
      })
      const binding = store.observeManagedClaudeNode?.(input.nodeId).binding
      return { ...result, ...(binding ? { managedClaudeBinding: binding } : {}) }
    },
  })
  registerOperation(controlSurface, nodeCreateOperation, {
    defaultErrorCode: 'common.unexpected',
    handle: async (ctx, input) =>
      queued(mutationQueue, async () => {
        ctx.assertActive?.()
        const { store, locatorDeps, runtime } = await withDeps(ctx, { write: 'node.create' })
        const created = await createNodeForNodeControl({
          store,
          locatorDeps,
          runtime,
          input,
          now: ctx.now(),
          admission,
          replacements,
          authority: ctx.requestAuth?.kind === 'session-grant' ? ctx.requestAuth.grant : undefined,
          callerNodeId:
            ctx.requestAuth?.kind === 'session-grant' ? ctx.requestAuth.grant.nodeId : null,
        })
        return noteTerminalCommand(deps.terminalRuns, input, created)
      }),
  })
  registerOperation(controlSurface, nodeUpdateOperation, {
    defaultErrorCode: 'common.unexpected',
    handle: async (ctx, input) =>
      queued(
        mutationQueue,
        async () =>
          await updateNodeForNodeControl({
            store: await readStore(),
            input,
            authority: mutationAuthority(ctx),
            assertActive: ctx.assertActive,
          }),
      ),
  })
  registerOperation(controlSurface, nodeMoveOperation, {
    defaultErrorCode: 'common.unexpected',
    handle: async (ctx, input) =>
      queued(
        mutationQueue,
        async () =>
          await moveNodesForNodeControl({
            store: toNodeControlStateStore(await deps.getPersistenceStore()),
            input,
            listMounts: async projectId => (await deps.topology.listMounts({ projectId })).mounts,
            assertActive: ctx.assertActive,
          }),
      ),
  })
  registerOperation(controlSurface, nodeDeleteOperation, {
    defaultErrorCode: 'common.unexpected',
    handle: async (ctx, input) =>
      queued(mutationQueue, async () => {
        const runtime = {
          ...createRuntimeDeps(
            controlSurface,
            ctx,
            deps.closeWebsiteNode,
            deps.closePluginNode,
            admission,
            deps.killExactSession,
          ),
          cleanupManagedSession: deps.cleanupManagedSession,
        }
        const store = {
          ...toNodeControlStateStore(await deps.getPersistenceStore()),
          observeTerminalRun: deps.terminalRuns?.observe,
        }
        return await deleteNodeForNodeControl({
          store,
          runtime,
          mayEndSession: grantMayEndSession(ctx, store),
          input,
          callerNodeId:
            ctx.requestAuth?.kind === 'session-grant' ? ctx.requestAuth.grant.nodeId : null,
          now: ctx.now(),
          assertActive: ctx.assertActive,
        })
      }),
  })
  registerOperation(controlSurface, canvasArrangeOperation, {
    defaultErrorCode: 'common.unexpected',
    handle: async (ctx, input) =>
      queued(
        mutationQueue,
        async () =>
          await arrangeCanvasForNodeControl({
            store: toNodeControlStateStore(await deps.getPersistenceStore()),
            input,
            assertActive: ctx.assertActive,
            observeAgentStatus: deps.readAgentRun
              ? sessionId => observedAgentStatusOf(deps.readAgentRun?.(sessionId))
              : undefined,
          }),
      ),
  })
  registerOperation(controlSurface, websiteNavigateOperation, {
    defaultErrorCode: 'common.unexpected',
    handle: async (ctx, input) =>
      queued(mutationQueue, async () =>
        navigateWebsiteForNodeControl({
          store: await readStore(),
          input,
          dispatch: intent => websiteIntents.dispatch(intent, windowIntentCaller(ctx)),
          now: ctx.now(),
          assertActive: ctx.assertActive,
        }),
      ),
  })
  registerOperation(controlSurface, websiteControlOperation, {
    defaultErrorCode: 'common.unexpected',
    handle: async (ctx, input) =>
      controlWebsiteForNodeControl({
        store: await readStore(),
        input,
        dispatch: intent => websiteIntents.dispatch(intent, windowIntentCaller(ctx)),
        now: ctx.now(),
        assertActive: ctx.assertActive,
      }),
  })
  registerOperation(controlSurface, canvasFocusOperation, {
    defaultErrorCode: 'common.unexpected',
    handle: async (ctx, input) => {
      const persistenceStore = await deps.getPersistenceStore()
      const store = toNodeControlStateStore(persistenceStore)
      const locatorDeps = createLocatorDeps(controlSurface, deps.topology, ctx, {
        write: 'canvas.focus',
      })
      const resolved = await resolveCanvasFocusTargetForNodeControl({
        store,
        locatorDeps,
        target: input.target,
      })
      const payload: SyncEventPayload = {
        type: 'canvas.focus',
        revision: await persistenceStore.readAppStateRevision(),
        projectId: resolved.projectId,
        target: resolved.target,
        createdAt: ctx.now().toISOString(),
      }
      ctx.assertActive?.()
      const deliveredClientCount = deps.publishSyncEvent?.(payload) ?? 0
      return {
        projectId: resolved.projectId,
        target: resolved.target,
        deliveredClientCount,
        delivered: deliveredClientCount > 0,
      } satisfies CanvasFocusResult
    },
  })
}
