import type { ManagedCanvasNodeKind, MoveNodesInput } from '../../../../shared/contracts/dto'
import { createAppError } from '../../../../shared/errors/appError'
import type {
  NodeControlAppState,
  NodeControlNode,
  NodeControlSpace,
  NodeControlTerminalRunObserver,
  NodeControlWorkspace,
} from './nodeControlState'
import { findNodeForNodeControl, isManagedNodeKind, toCanvasNodeSummary } from './nodeDtos'
import { assertNodeTargetMatches } from './nodeTargetExpectations'

export type MoveTarget = { node: NodeControlNode; fromSpaceId: string | null }

export type ResolvedMoveTargets = {
  workspace: NodeControlWorkspace
  targets: MoveTarget[]
  destination: NodeControlSpace | null
  reference?: NodeControlNode
}

const quote = (value: string) => JSON.stringify(value)

/** Resolve nodes, reference and destination against one snapshot; every refusal changes nothing. */
export function resolveMoveTargets(
  state: NodeControlAppState,
  input: MoveNodesInput,
  /** Reads a terminal's run for its state, as node list does; absent, terminals read unknown. */
  observeTerminalRun?: NodeControlTerminalRunObserver,
): ResolvedMoveTargets {
  const targets = [...new Set(input.nodeIds)].map(nodeId => {
    const found = findNodeForNodeControl(state.workspaces, nodeId)
    if (!found) {
      throw createAppError('node.not_found', {
        debugMessage: `Node ${quote(nodeId)} was not found. Nothing was changed.`,
        details: { nodeId },
      })
    }
    // Part of the plan, so every compare-and-set replay checks the snapshot it writes on: still
    // the kind, Space, state and title the caller selected it by.
    assertNodeTargetMatches(
      toCanvasNodeSummary({
        node: found.node,
        workspace: found.workspace,
        spaceId: found.spaceId,
        observeTerminalRun,
      }),
      input,
    )
    return found
  })
  const workspace = targets[0].workspace
  const foreign = targets.find(target => target.workspace.id !== workspace.id)
  if (foreign) {
    throw createAppError('common.invalid_input', {
      debugMessage: `Nodes ${quote(targets[0].node.id)} and ${quote(foreign.node.id)} belong to different projects; a move stays inside one project. Nothing was changed.`,
      details: { reason: 'cross_project' },
    })
  }
  const movedIds = new Set(targets.map(target => target.node.id))
  let reference: { node: NodeControlNode; spaceId: string | null } | undefined
  if (input.placement?.kind === 'near') {
    const nodeId = input.placement.nodeId
    const found = findNodeForNodeControl(state.workspaces, nodeId)
    if (!found) {
      throw createAppError('node.not_found', {
        debugMessage: `Reference node ${quote(nodeId)} was not found. Nothing was changed.`,
        details: { nodeId },
      })
    }
    if (found.workspace.id !== workspace.id) {
      throw createAppError('common.invalid_input', {
        debugMessage: `Reference node ${quote(nodeId)} belongs to another project. Nothing was changed.`,
        details: { reason: 'cross_project' },
      })
    }
    if (movedIds.has(found.node.id)) {
      throw createAppError('common.invalid_input', {
        debugMessage: `Reference node ${quote(nodeId)} is one of the moved nodes; place them near another node. Nothing was changed.`,
        details: { reason: 'reference_is_moved' },
      })
    }
    reference = { node: found.node, spaceId: found.spaceId }
  }
  const to =
    input.to ??
    (reference
      ? reference.spaceId
        ? { kind: 'space' as const, spaceId: reference.spaceId }
        : { kind: 'root' as const }
      : undefined)
  if (!to) {
    throw createAppError('common.invalid_input', {
      debugMessage:
        'Choose a destination Space, the root canvas, or a reference node to move beside.',
    })
  }
  const destination =
    to.kind === 'space' ? resolveDestinationSpace(state, workspace, to.spaceId) : null
  if (reference && reference.spaceId !== (destination?.id ?? null)) {
    throw createAppError('common.invalid_input', {
      debugMessage: `Reference node ${quote(reference.node.id)} is ${reference.spaceId ? `in Space ${quote(reference.spaceId)}` : 'on the root canvas'}, not in the destination; a near placement stays beside it in its own container. Nothing was changed.`,
      details: {
        reason: 'reference_outside_destination',
        next: [
          `opencove node move ${[...movedIds].map(id => `--node ${id}`).join(' ')} --near ${reference.node.id}`,
        ],
      },
    })
  }
  return {
    workspace,
    targets: targets.map(target => ({ node: target.node, fromSpaceId: target.spaceId })),
    destination,
    ...(reference ? { reference: reference.node } : {}),
  }
}

function resolveDestinationSpace(
  state: NodeControlAppState,
  workspace: NodeControlWorkspace,
  spaceId: string,
): NodeControlSpace {
  const space = workspace.spaces.find(candidate => candidate.id === spaceId)
  if (space) {
    return space
  }
  const elsewhere = state.workspaces.find(candidate =>
    candidate.spaces.some(item => item.id === spaceId),
  )
  if (elsewhere) {
    throw createAppError('common.invalid_input', {
      debugMessage: `Space ${quote(spaceId)} belongs to project ${quote(elsewhere.id)}, but the nodes belong to project ${quote(workspace.id)}; nodes cannot move across projects. Nothing was changed.`,
      details: { reason: 'cross_project' },
    })
  }
  throw createAppError('space.not_found', {
    debugMessage: `Space ${quote(spaceId)} was not found. Nothing was changed.`,
    details: { spaceId },
  })
}

const ACTIVE_AGENT_STATUSES = new Set(['running', 'standby', 'restoring'])

/** The canvas refuses the same transfer: a task whose agent is working stays in its Space. */
export function assertTaskCanChangeSpace(workspace: NodeControlWorkspace, node: NodeControlNode) {
  if (node.kind !== 'task') {
    return
  }
  const task =
    node.task && typeof node.task === 'object' ? (node.task as Record<string, unknown>) : {}
  const linked =
    typeof task.linkedAgentNodeId === 'string'
      ? workspace.nodes.find(candidate => candidate.id === task.linkedAgentNodeId)
      : undefined
  if (task.status === 'doing' || (linked && ACTIVE_AGENT_STATUSES.has(linked.status ?? ''))) {
    throw createAppError('node.unsupported_operation', {
      debugMessage: `Task ${quote(node.id)} has an active agent and cannot move to another Space, as on the canvas. Release the task first. Nothing was changed.`,
      details: { reason: 'task_in_progress', nodeId: node.id },
    })
  }
}

/** Size-only placement uses the node footprint; the kind is only a sizing fallback. */
export function placementKind(node: NodeControlNode): ManagedCanvasNodeKind {
  return isManagedNodeKind(node.kind) ? node.kind : 'note'
}
