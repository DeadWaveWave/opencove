import { createAppError } from '../../../../shared/errors/appError'
import type { PushedBystander } from '../../../../shared/contracts/dto/workspaceBootstrap'
import { shellWord } from '../../../../shared/utils/shellWord'
import { planCreateSpacePushAway } from '../../domain/spaceCreatePushAway'
import { computeSpaceRectFromNodes } from '../../domain/workspaceSpaceLayout'
import { planNodeMove } from './nodeControlMove'
import {
  replaceNodeControlWorkspace,
  type NodeControlAppState,
  type NodeControlSpace,
  type NodeControlWorkspace,
} from './nodeControlState'
import { guardNodeLayout, nodeMoveCommands, type NodeLayoutWarning } from './nodeLayoutGuard'

export interface SpaceGroupPlan {
  state: NodeControlAppState
  space: NodeControlSpace
  wrappedNodeIds: string[]
  movedNodeIds: string[]
  /** Spaces and loose nodes pushed out of the new Space's way (members travel with their Space). */
  pushed: PushedBystander[]
  warnings: NodeLayoutWarning[]
}

/**
 * The GUI's "Create Space" from selected windows, as one pure plan: root-canvas nodes are wrapped
 * where they are (bounding box plus the canvas padding), nodes inside other Spaces are moved in
 * with node move's rules (automatic placement inside the new Space), then the shared Create Space
 * push-away moves bystanders out of the new Space. The layout guard then checks the result against
 * the canvas before the Space existed: a wrap is the caller's explicit geometry.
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
  const grouped = state.workspaces.find(candidate => candidate.id === workspace.id)!
  // Like Create Space in OpenCove: the new Space stays where it was drawn and pushes every
  // non-member node and every other Space out of its way, to the right.
  const { workspace: after, pushed } = pushAwayFromNewSpace(grouped, space.id)
  state = replaceNodeControlWorkspace(state, after)
  const command = [
    `opencove space create --name ${shellWord(space.name)}`,
    ...nodeIds.map(id => `--move ${id}`),
  ].join(' ')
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
        .flatMap(id => nodeMoveCommands(wrappedNodeIds, `--to ${id}`)),
      `${command} --allow-overlap`,
    ],
    coverNext: covered => [
      `${command} ${[...new Set(covered.map(item => `--move ${item.nodeId}`))].join(' ')}`,
    ],
  })
  return {
    state,
    space: after.spaces.find(candidate => candidate.id === space.id)!,
    wrappedNodeIds,
    movedNodeIds,
    pushed,
    warnings,
  }
}

function pushAwayFromNewSpace(
  workspace: NodeControlWorkspace,
  spaceId: string,
): { workspace: NodeControlWorkspace; pushed: PushedBystander[] } {
  const plan = planCreateSpacePushAway({
    spaces: workspace.spaces,
    nodes: workspace.nodes.map(node => ({
      id: node.id,
      rect: { ...node.position, width: node.width, height: node.height },
    })),
    newSpaceId: spaceId,
  })
  const pushed: PushedBystander[] = []
  const spaces = workspace.spaces.map(space => {
    const rect = plan.spaceRects.get(space.id)
    if (!rect || !space.rect || (rect.x === space.rect.x && rect.y === space.rect.y)) {
      return space
    }
    pushed.push({
      id: space.id,
      kind: 'space',
      title: space.name,
      from: { x: space.rect.x, y: space.rect.y },
      to: { x: rect.x, y: rect.y },
    })
    return { ...space, rect }
  })
  const owned = new Set(workspace.spaces.flatMap(space => space.nodeIds))
  const nodes = workspace.nodes.map(node => {
    const position = plan.nodePositions.get(node.id)
    if (!position || (position.x === node.position.x && position.y === node.position.y)) {
      return node
    }
    if (!owned.has(node.id)) {
      pushed.push({
        id: node.id,
        kind: 'node',
        title: node.title,
        from: { ...node.position },
        to: position,
      })
    }
    return { ...node, position }
  })
  return { workspace: { ...workspace, spaces, nodes }, pushed }
}
