import { createAppError } from '../../../../shared/errors/appError'
import { computeSpaceRectFromNodes } from '../../domain/workspaceSpaceLayout'
import { planNodeMove } from './nodeControlMove'
import {
  replaceNodeControlWorkspace,
  type NodeControlAppState,
  type NodeControlSpace,
  type NodeControlWorkspace,
} from './nodeControlState'
import { guardNodeLayout, type NodeLayoutWarning } from './nodeLayoutGuard'

export interface SpaceGroupPlan {
  state: NodeControlAppState
  space: NodeControlSpace
  wrappedNodeIds: string[]
  movedNodeIds: string[]
  warnings: NodeLayoutWarning[]
}

/**
 * The GUI's "Create Space" from selected windows, as one pure plan: root-canvas nodes are wrapped
 * where they are (bounding box plus the canvas padding), nodes inside other Spaces are moved in
 * with node move's rules (automatic placement inside the new Space). The layout guard decides
 * overlap against the canvas before the Space existed: a wrap is the caller's explicit geometry.
 */
export function planSpaceGroup(options: {
  state: NodeControlAppState
  workspace: NodeControlWorkspace
  /** The new Space, already placed automatically, without members. */
  space: NodeControlSpace
  nodeIds: string[]
  allowOverlap?: boolean
}): SpaceGroupPlan {
  const { workspace, nodeIds } = options
  for (const nodeId of nodeIds) {
    if (!workspace.nodes.some(node => node.id === nodeId)) {
      throw createAppError('node.not_found', {
        debugMessage: `Node ${JSON.stringify(nodeId)} was not found in this project. Nothing was changed.`,
        details: { nodeId },
      })
    }
  }
  const memberOf = (nodeId: string) =>
    workspace.spaces.some(space => space.nodeIds.includes(nodeId))
  const wrappedNodeIds = nodeIds.filter(nodeId => !memberOf(nodeId))
  const movedNodeIds = nodeIds.filter(memberOf)
  const wrapped = workspace.nodes.filter(node => wrappedNodeIds.includes(node.id))
  const frames = wrapped.map(node => ({ ...node.position, width: node.width, height: node.height }))
  const space = {
    ...options.space,
    nodeIds: [],
    rect: frames.length ? computeSpaceRectFromNodes(frames) : options.space.rect,
  }
  let state = replaceNodeControlWorkspace(options.state, {
    ...workspace,
    spaces: [...workspace.spaces, space],
  })
  const to = { kind: 'space' as const, spaceId: space.id }
  // The final guard below compares against the canvas without the new Space; these only build.
  if (frames.length) {
    const origin = {
      x: Math.min(...frames.map(frame => frame.x)),
      y: Math.min(...frames.map(frame => frame.y)),
    }
    state = planNodeMove(state, {
      nodeIds: wrappedNodeIds,
      to,
      placement: { kind: 'at', ...origin },
      allowOverlap: true,
    }).state
  }
  if (movedNodeIds.length) {
    state = planNodeMove(state, { nodeIds: movedNodeIds, to, allowOverlap: true }).state
  }
  const after = state.workspaces.find(candidate => candidate.id === workspace.id)!
  const nodeFlags = nodeIds.map(id => `--move ${id}`).join(' ')
  const warnings = guardNodeLayout({
    before: workspace,
    after,
    explicit: frames.length > 0,
    allowOverlap: options.allowOverlap,
    placed: { nodeIds: wrappedNodeIds, destinationId: space.id },
    next: spaceIds => [
      ...spaceIds
        .filter(id => id !== space.id)
        .slice(0, 1)
        .map(
          id => `opencove node move ${wrappedNodeIds.map(n => `--node ${n}`).join(' ')} --to ${id}`,
        ),
      `opencove space create --name ${JSON.stringify(space.name)} ${nodeFlags} --allow-overlap`,
    ],
  })
  return {
    state,
    space: after.spaces.find(candidate => candidate.id === space.id)!,
    wrappedNodeIds,
    movedNodeIds,
    warnings,
  }
}
