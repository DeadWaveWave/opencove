import type { NodeLineageRecord } from '../../domain/nodeLineage'
import { projectNodeLineages } from '../nodeLineage/NodeLineageOwner'
import type { CreateNodeInput, CreateNodeResult } from '../../../../shared/contracts/dto'
import { createAppError, toAppErrorDescriptor } from '../../../../shared/errors/appError'
import { normalizeAgentSettings } from '../../../settings/domain/agentSettings'
import { resolveNodeCreationTarget, type ResolvedNodeCreationTarget } from './nodeCreationTarget'
import type { SpaceLocatorResolverDeps } from './spaceLocator'
import type { NodeControlRuntimeDeps } from './nodeControlUseCases'
import {
  isNodeControlRevisionConflict,
  replaceNodeControlWorkspace,
  requireNodeControlState,
  type NodeControlAppStateStore,
  type NodeControlNode,
  type NodeControlWorkspace,
} from './nodeControlState'
import { guardNodeLayout } from './nodeLayoutGuard'
import { refusedCreate } from './nodeCreateRefusal'
import { resolvePlacement, workspaceWithNode } from './nodeCreatePlacement'
import { pushedBystanders } from './nodePlacementPushAway'
import { nodeNearPlacement } from './nodeNearSide'
import { resolveCreateFrame } from './nodeDataFactory'
import { toCanvasNodeDetail } from './nodeDtos'
import { assertTaskCanTakeAgent, linkAgentToTask } from './nodeTaskLink'

function targetIdentity(target: ResolvedNodeCreationTarget) {
  return JSON.stringify([
    target.workspace.id,
    target.space?.id ?? null,
    target.mount?.mountId ?? null,
    target.endpoint.endpointId,
    target.mount?.rootUri ?? null,
    target.workingDirectory,
    target.referenceSpaceId,
  ])
}

/** Retry only the pure insertion plan. A process is launched once, outside this owner. */
export async function commitCreatedNode(options: {
  store: NodeControlAppStateStore
  locatorDeps: SpaceLocatorResolverDeps
  runtime: NodeControlRuntimeDeps
  input: CreateNodeInput
  node: NodeControlNode
  initialTarget: ResolvedNodeCreationTarget
  taskNodeId?: string
  now: Date
  lineage?: NodeLineageRecord | null
  callerNodeId?: string | null
  /** The placement planned on `revision`; reused while the stored revision is unchanged. */
  planned?: { revision: number; placement: ReturnType<typeof resolvePlacement> }
}): Promise<CreateNodeResult> {
  for (let attempt = 0; attempt < 3; attempt++) {
    options.runtime.assertActive?.()
    const expectedRevision = await options.store.readAppStateRevision()
    const state = requireNodeControlState(await options.store.readAppState())
    const current = await resolveNodeCreationTarget(state, options.locatorDeps, options.input)
    if (targetIdentity(current) !== targetIdentity(options.initialTarget)) {
      throw createAppError('common.invalid_input', {
        debugMessage: 'Node creation target changed before persistence; no node was inserted.',
      })
    }
    await options.runtime.validateTarget?.(current)
    options.runtime.assertActive?.()
    if (
      state.workspaces.some(workspace => workspace.nodes.some(node => node.id === options.node.id))
    ) {
      throw createAppError('persistence.invalid_state', {
        debugMessage: 'New node identity already exists; creation was not replayed.',
      })
    }
    const placement =
      options.planned?.revision === expectedRevision
        ? options.planned.placement
        : resolvePlacement({
            workspace: current.workspace,
            space: current.space,
            kind: options.input.kind,
            bucket: normalizeAgentSettings(state.settings).standardWindowSizeBucket,
            frame: options.input.frame,
            callerNodeId: options.callerNodeId,
            reference: current.reference,
          })
    const frame = resolveCreateFrame({
      kind: options.input.kind,
      size: placement.size,
      placement: placement.placement,
      frame: options.input.frame,
    })
    const node = {
      ...options.node,
      position: { x: frame.x, y: frame.y },
      width: frame.width,
      height: frame.height,
    }
    const spaceId = current.space?.id ?? null
    if (options.taskNodeId !== undefined) {
      assertTaskCanTakeAgent({
        workspace: current.workspace,
        spaceId,
        taskNodeId: options.taskNodeId,
      })
    }
    const inserted = workspaceWithNode(
      current.workspace,
      node,
      spaceId,
      !hasExplicitPosition(options.input),
    )
    const warnings = guardCreatedNodeLayout(current.workspace, inserted, options.input, node)
    const workspace =
      options.taskNodeId === undefined
        ? inserted
        : linkAgentToTask(inserted, {
            taskNodeId: options.taskNodeId,
            agentNodeId: node.id,
            now: options.now.toISOString(),
          })
    options.runtime.assertActive?.()
    const nextState = replaceNodeControlWorkspace(state, workspace)
    const result = options.lineage
      ? await options.store.commitCreatedNodeState!(nextState, {
          expectedRevision,
          lineage: options.lineage,
        })
      : await options.store.writeAppState(nextState, { expectedRevision })
    if (result.ok) {
      return {
        revision: result.revision ?? (await options.store.readAppStateRevision()),
        projectId: workspace.id,
        spaceId,
        node: (
          await projectNodeLineages(options.store, [
            toCanvasNodeDetail({
              node,
              workspace,
              spaceId,
              observeTerminalRun: options.store.observeTerminalRun,
            }),
          ])
        )[0],
        pushed: pushedBystanders(current.workspace, inserted, spaceId, new Set([node.id])),
        ...(options.input.near && current.reference
          ? { placement: nearPlacement(workspace, current.reference, node) }
          : {}),
        ...(warnings.length ? { warnings } : {}),
      }
    }
    if (!isNodeControlRevisionConflict(result.error) || attempt === 2) {
      throw createAppError(result.error)
    }
  }
  throw new Error('Node creation persistence attempts exhausted.')
}

const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value)

/** Explicit x or y is the caller's geometry; without both, placement is automatic. */
export const hasExplicitPosition = (input: CreateNodeInput) =>
  finite(input.frame?.x) || finite(input.frame?.y)
const spaceIdOf = (workspace: NodeControlWorkspace, nodeId: string) =>
  workspace.spaces.find(space => space.nodeIds.includes(nodeId))?.id ?? null

/** Explicit x/y are the caller's geometry; every other creation uses automatic placement. */
export function guardCreatedNodeLayout(
  before: NodeControlWorkspace,
  after: NodeControlWorkspace,
  input: CreateNodeInput,
  node: Pick<NodeControlNode, 'id' | 'kind'>,
) {
  try {
    return guardNodeLayout({
      before,
      after,
      explicit: hasExplicitPosition(input),
      allowOverlap: input.allowOverlap,
      placed: { nodeIds: [node.id], destinationId: spaceIdOf(after, node.id) },
    })
  } catch (error) {
    throw refusedCreate(error, after, node, before)
  }
}

/** An unknown write outcome must not tear down a session that may already belong to a window. */
export async function cleanupFailedNodeCreation(
  store: NodeControlAppStateStore,
  runtime: NodeControlRuntimeDeps,
  node: NodeControlNode,
  error: unknown,
): Promise<never> {
  let persisted: boolean | null = null
  try {
    const current = await store.readAppState()
    if (current) {
      persisted = current.workspaces.some(workspace =>
        workspace.nodes.some(
          item =>
            item.id === node.id &&
            item.kind === node.kind &&
            (!node.sessionId || item.sessionId === node.sessionId),
        ),
      )
    }
  } catch {
    /* An unavailable read cannot prove that the write did not commit. */
  }
  if (persisted === false && node.sessionId && store.isRuntimeReferenced) {
    try {
      persisted = store.isRuntimeReferenced(node.sessionId)
    } catch {
      persisted = null
    }
  }
  if (persisted === false) {
    if (node.sessionId) {
      try {
        await runtime.killSession(node.sessionId)
      } catch {
        /* Preserve the original persistence error. */
      }
    }
    throw error
  }
  const descriptor = toAppErrorDescriptor(error, 'persistence.io_failed')
  throw createAppError({
    ...descriptor,
    debugMessage: `${persisted ? 'The node was found in persisted state' : 'The persistence outcome could not be confirmed'}; ${node.sessionId ? 'session retained' : 'creation was not replayed'}. Inspect node ${node.id} before retrying creation. Original error: ${(descriptor.debugMessage ?? 'Node persistence failed.').slice(0, 1000)}`,
  })
}

/** The anchor where it is after the write (a push may have moved it), and the side the node took. */
function nearPlacement(
  workspace: NodeControlWorkspace,
  reference: NodeControlNode,
  node: NodeControlNode,
) {
  const anchor = workspace.nodes.find(candidate => candidate.id === reference.id) ?? reference
  return nodeNearPlacement(anchor, node)
}
