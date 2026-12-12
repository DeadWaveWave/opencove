import type { CreateNodeInput, ManagedCanvasNodeKind } from '../../../../shared/contracts/dto'
import { clampFrameSize } from './nodeDataFactory'
import { createAppError } from '../../../../shared/errors/appError'
import type { NodeControlNode, NodeControlSpace, NodeControlWorkspace } from './nodeControlState'
import {
  resolveCanonicalNodeSize,
  type WorkspaceCanonicalSizeBucket,
} from '../../domain/workspaceNodeSizing'
import { computeSpaceRectFromNodes, SPACE_NODE_PADDING } from '../../domain/workspaceSpaceLayout'
import { spaceGrowthRanker } from './nodeCreateSpaceGrowth'
import {
  choosePushAwaySlot,
  growPlacementSpaces,
  placementPlanningAffordable,
} from './nodePlacementPushAway'
import { nodeNearSpaceRects } from './nodeNearSpaceRects'
import { resolveWorkspaceNodesPlacement } from '../../domain/workspaceNodePlacement'
import { isDirectoryWindowKind } from '../../domain/filesystemCanvasNode'

/**
 * Inserts a created node and grows its Space. With `pushAway` (automatic placement), growth that
 * would run into a neighbour pushes the neighbours aside as the canvas does instead. A Space
 * without a stored rectangle grows from its shown bounds (its members and child Spaces), never
 * from the new node alone: that would leave its existing content outside it.
 */
export function workspaceWithNode(
  workspace: NodeControlWorkspace,
  node: NodeControlNode,
  spaceId: string | null,
  pushAway = false,
): NodeControlWorkspace {
  const placed: NodeControlWorkspace = {
    ...workspace,
    nodes: [...workspace.nodes, node],
    spaces: workspace.spaces.map(space => ({
      ...space,
      nodeIds:
        space.id === spaceId
          ? [...space.nodeIds.filter(id => id !== node.id), node.id]
          : space.nodeIds.filter(id => id !== node.id),
    })),
    ...(isDirectoryWindowKind(node.kind)
      ? { collapsedNodeIds: [...(workspace.collapsedNodeIds ?? []), node.id] }
      : {}),
  }
  return spaceId
    ? growPlacementSpaces({
        before: workspace,
        placed,
        spaceId,
        rect: { x: node.position.x, y: node.position.y, width: node.width, height: node.height },
        seedRects: nodeNearSpaceRects(workspace),
        pushAway,
      })
    : placed
}

function resolveSpaceRect(
  workspace: NodeControlWorkspace,
  space: NodeControlSpace,
): { x: number; y: number; width: number; height: number } | null {
  if (space.rect) {
    return space.rect
  }

  const nodeById = new Map(workspace.nodes.map(node => [node.id, node]))
  const ownedNodes = space.nodeIds
    .map(nodeId => nodeById.get(nodeId))
    .filter((node): node is NodeControlNode => Boolean(node))
  if (ownedNodes.length === 0) {
    return null
  }

  return computeSpaceRectFromNodes(
    ownedNodes.map(node => ({
      x: node.position.x,
      y: node.position.y,
      width: node.width,
      height: node.height,
    })),
  )
}

/** The boundary supplies only an authenticated caller ID; geometry stays workspace-owned. */
function rootCreationAnchor(
  workspace: NodeControlWorkspace,
  callerNodeId?: string | null,
  effectiveRects?: ReturnType<typeof nodeNearSpaceRects> | null,
) {
  const caller = callerNodeId ? workspace.nodes.find(node => node.id === callerNodeId) : undefined
  if (!caller) {
    return { x: 0, y: 0 }
  }
  const space = workspace.spaces.find(candidate => candidate.nodeIds.includes(caller.id))
  const rect = space ? (effectiveRects?.get(space.id) ?? resolveSpaceRect(workspace, space)) : null
  return {
    x: (rect ? rect.x + rect.width : caller.position.x + caller.width) + SPACE_NODE_PADDING,
    y: caller.position.y,
  }
}

/**
 * Candidate anchors only, nearest first; the shared solver owns collision checks and fallback and
 * ranks them by growth tier lazily (`rankPreferredAnchor`), so the tier of a far candidate is
 * never computed once a near one is free and needs no growth.
 */
function nearCreationAnchors(
  reference: NodeControlNode,
  size: { width: number; height: number },
  nodes: NodeControlNode[],
) {
  const { x, y } = reference.position
  const right = x + reference.width,
    bottom = y + reference.height
  const ys = [
    ...new Set([y, ...nodes.map(node => node.position.y + node.height + SPACE_NODE_PADDING)]),
  ].filter(value => value >= y)
  const xs = [
    ...new Set([
      x,
      right - size.width,
      ...nodes.flatMap(node => [
        node.position.x + node.width + SPACE_NODE_PADDING,
        node.position.x - size.width - SPACE_NODE_PADDING,
      ]),
    ]),
  ]
  const candidates = [
    ...ys.map(top => ({ x: right + SPACE_NODE_PADDING, y: top, side: 0, offset: top - y })),
    ...xs.map(left => ({
      x: left,
      y: bottom + SPACE_NODE_PADDING,
      side: 1,
      offset: Math.abs(left - x),
    })),
    ...ys.map(top => ({
      x: x - size.width - SPACE_NODE_PADDING,
      y: top,
      side: 2,
      offset: top - y,
    })),
    // Reuse the same edge coordinates for farther-out, top-aligned slots as well.
    ...xs.map(left => ({ x: left, y, side: 3, offset: Math.abs(left - x) })),
  ].map(point => ({
    ...point,
    distance: Math.hypot(
      Math.max(x - point.x - size.width, point.x - right, 0),
      Math.max(y - point.y - size.height, point.y - bottom, 0),
    ),
  }))
  return candidates
    .sort((a, b) => a.distance - b.distance || a.side - b.side || a.offset - b.offset)
    .map(point => ({ x: point.x, y: point.y }))
}

export function resolvePlacement(options: {
  workspace: NodeControlWorkspace
  space: NodeControlSpace | null
  kind: ManagedCanvasNodeKind
  bucket: WorkspaceCanonicalSizeBucket
  frame?: CreateNodeInput['frame']
  callerNodeId?: string | null
  reference?: NodeControlNode
  /** An exact footprint (e.g. a moved node or group) instead of the kind's default size. */
  size?: { width: number; height: number }
  /** Nodes that are being relocated: they keep anchoring but are not obstacles. */
  excludeNodeIds?: ReadonlySet<string>
}): { placement: { x: number; y: number }; size: { width: number; height: number } } {
  const defaultSize = resolveCanonicalNodeSize({ kind: options.kind, bucket: options.bucket })
  const explicitX =
    typeof options.frame?.x === 'number' && Number.isFinite(options.frame.x)
      ? options.frame.x
      : null
  const explicitY =
    typeof options.frame?.y === 'number' && Number.isFinite(options.frame.y)
      ? options.frame.y
      : null

  if (explicitX !== null && explicitY !== null) {
    return { placement: { x: explicitX, y: explicitY }, size: defaultSize }
  }

  const effectiveRects = options.reference ? nodeNearSpaceRects(options.workspace) : null
  const targetSpaceRect = options.space
    ? (effectiveRects?.get(options.space.id) ?? resolveSpaceRect(options.workspace, options.space))
    : null
  const automaticRoot = !options.space && explicitX === null && explicitY === null
  const rootAnchor = automaticRoot
    ? rootCreationAnchor(
        options.workspace,
        options.reference?.id ?? options.callerNodeId,
        effectiveRects,
      )
    : { x: 0, y: 0 }
  const size =
    options.size ??
    (automaticRoot || options.reference
      ? clampFrameSize({
          kind: options.kind,
          width: options.frame?.width ?? defaultSize.width,
          height: options.frame?.height ?? defaultSize.height,
        })
      : defaultSize)
  const anchor =
    options.reference && options.space
      ? {
          x: options.reference.position.x + options.reference.width + SPACE_NODE_PADDING,
          y: options.reference.position.y,
        }
      : targetSpaceRect
        ? { x: targetSpaceRect.x + SPACE_NODE_PADDING, y: targetSpaceRect.y + SPACE_NODE_PADDING }
        : rootAnchor
  const spaceRects = options.workspace.spaces
    .map(space => effectiveRects?.get(space.id) ?? space.rect)
    .filter((rect): rect is { x: number; y: number; width: number; height: number } =>
      Boolean(rect),
    )
  const obstacles = options.excludeNodeIds
    ? options.workspace.nodes.filter(node => !options.excludeNodeIds!.has(node.id))
    : options.workspace.nodes
  // Never a refusal: within its scan radius, automatic placement in a Space prefers a slot whose
  // growth keeps the Space (and its ancestors) clear of Spaces outside its branch and of nodes
  // outside its subtree. When it finds none, the node goes right beside the Space's content and
  // the caller's growth step pushes the neighbours aside (`choosePushAwaySlot`).
  // Beyond the cost ceiling the plain slot is taken: no ranking, no push (the guard warns).
  const planned =
    options.space && placementPlanningAffordable(options.workspace) ? options.space : null
  const growthTier = planned
    ? spaceGrowthRanker(
        options.workspace,
        planned.id,
        effectiveRects ?? nodeNearSpaceRects(options.workspace),
        options.excludeNodeIds,
      )
    : () => 0
  const placementInput: Parameters<typeof resolveWorkspaceNodesPlacement>[0] = {
    anchor,
    size,
    nodes: obstacles.map(node => ({
      id: node.id,
      position: node.position,
      data: { width: node.width, height: node.height },
    })),
    spaceRects,
    targetSpaceRect,
    overflowDirections: targetSpaceRect ? ['right', 'down', 'left', 'up'] : undefined,
    acceptGrowth: planned ? rect => growthTier(rect) < 2 : undefined,
    // Compact, balanced growth for automatic placement; `--near` keeps its own anchor order.
    compactGrowth: !options.reference,
  }
  let resolved = resolveWorkspaceNodesPlacement({
    ...placementInput,
    preferredAnchors:
      options.reference &&
      (options.space ||
        !options.workspace.spaces.some(space => space.nodeIds.includes(options.reference!.id)))
        ? nearCreationAnchors(options.reference, size, obstacles)
        : undefined,
    rankPreferredAnchor: planned ? point => growthTier({ ...point, ...size }) : undefined,
  })
  const compactTier = growthTier({ ...resolved.placement, ...size })
  if (options.reference && options.space && resolved.canPlace && compactTier > 0) {
    // Include the existing bounded/overflow search in the tier comparison, without
    // changing compact ordering when both results have the same growth cost.
    const fallback = resolveWorkspaceNodesPlacement(placementInput)
    if (fallback.canPlace && growthTier({ ...fallback.placement, ...size }) < compactTier) {
      resolved = fallback
    }
  }

  if (
    options.space &&
    targetSpaceRect &&
    (!resolved.canPlace || growthTier({ ...resolved.placement, ...size }) === 2)
  ) {
    return {
      placement: !planned
        ? {
            x: targetSpaceRect.x + targetSpaceRect.width + SPACE_NODE_PADDING,
            y: targetSpaceRect.y + SPACE_NODE_PADDING,
          }
        : choosePushAwaySlot({
            workspace: options.workspace,
            spaceId: options.space.id,
            spaceRect: targetSpaceRect,
            size,
            reference: options.reference,
            excludeNodeIds: options.excludeNodeIds,
          }),
      size,
    }
  }

  if (!resolved.canPlace) {
    throw createAppError('common.invalid_input', {
      debugMessage: 'node.create could not find an available canvas slot.',
    })
  }

  return { placement: resolved.placement, size }
}
