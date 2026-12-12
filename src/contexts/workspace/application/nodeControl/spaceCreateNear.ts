import type { SpaceMoveReference } from '../../../../shared/contracts/dto/spaceLifecycle'
import type {
  SpaceCreatePlacement,
  SpaceNearSide,
} from '../../../../shared/contracts/dto/workspaceBootstrap'
import { createAppError } from '../../../../shared/errors/appError'
import { getCollapsedNodeSize } from '../../domain/collapsedNodeGeometry'
import { resolveWorkspaceNodesPlacement } from '../../domain/workspaceNodePlacement'
import type { NodeControlAppState, NodeControlWorkspace } from './nodeControlState'
import { nodeNearSpaceRects } from './nodeNearSpaceRects'

type Rect = { x: number; y: number; width: number; height: number }

/**
 * Gap between a Space placed with `near` and its anchor (the one `space move --near` keeps), and
 * the one `space update --grow` keeps from a sibling Space ahead of a growing side.
 */
export const SPACE_NEAR_GAP = 24

export interface SpaceNearAnchor {
  near: SpaceCreatePlacement['near']
  /** The rectangle the canvas shows for the anchor (a rect-less Space: its members' bounds). */
  rect: Rect
}

function quoted(name: string, id: string) {
  return JSON.stringify(name || id)
}

/**
 * The anchor of a Space created with `near`, on the level the Space is created on: the top level
 * of `workspace` (a root Space or a root-canvas node). Anything else is refused before any change.
 */
export function resolveSpaceNearAnchor(
  state: NodeControlAppState,
  workspace: NodeControlWorkspace,
  near: SpaceMoveReference,
  nodeIds: readonly string[],
): SpaceNearAnchor {
  const id = near.kind === 'space' ? near.spaceId : near.nodeId
  const find = (candidate: NodeControlWorkspace) =>
    near.kind === 'space'
      ? candidate.spaces.find(space => space.id === id)
      : candidate.nodes.find(node => node.id === id)
  const wrongLevel = (what: string, where: string) =>
    createAppError('common.invalid_input', {
      debugMessage:
        `${what} is ${where}; the new Space is created at the top level of project ${quoted(workspace.name, workspace.id)}. ` +
        'Place it beside a root Space or a root-canvas node of that project. Nothing was changed.',
      details: { reason: 'near_wrong_level', near: { id, kind: near.kind } },
    })
  if (!find(workspace)) {
    const other = state.workspaces.find(
      candidate => candidate.id !== workspace.id && find(candidate),
    )
    if (other) {
      const item = find(other)!
      const label = 'name' in item ? item.name : item.title
      throw wrongLevel(
        `${near.kind === 'space' ? 'Space' : 'Node'} ${quoted(label, id)}`,
        `in project ${quoted(other.name, other.id)}, not in project ${quoted(workspace.name, workspace.id)}`,
      )
    }
    throw createAppError(near.kind === 'space' ? 'space.not_found' : 'node.not_found', {
      debugMessage: `${near.kind === 'space' ? 'Space' : 'Node'} ${JSON.stringify(id)} for near was not found in this project. Nothing was changed.`,
    })
  }
  const spaceLabel = (spaceId: string) => {
    const space = workspace.spaces.find(candidate => candidate.id === spaceId)
    return `inside Space ${quoted(space?.name ?? '', spaceId)}`
  }
  if (near.kind === 'space') {
    const space = workspace.spaces.find(candidate => candidate.id === id)!
    if (space.parentSpaceId) {
      throw wrongLevel(`Space ${quoted(space.name, id)}`, spaceLabel(space.parentSpaceId))
    }
    const rect = nodeNearSpaceRects(workspace).get(id)
    if (!rect) {
      throw createAppError('common.invalid_input', {
        debugMessage: `Space ${quoted(space.name, id)} is empty and has no canvas boundary to place beside. Nothing was changed.`,
      })
    }
    return { near: { id, kind: 'space', name: space.name }, rect }
  }
  const node = workspace.nodes.find(candidate => candidate.id === id)!
  const owner = workspace.spaces.find(space => space.nodeIds.includes(id))
  if (owner) {
    throw wrongLevel(`Node ${quoted(node.title, id)}`, spaceLabel(owner.id))
  }
  if (nodeIds.includes(id)) {
    throw createAppError('common.invalid_input', {
      debugMessage: `Node ${quoted(node.title, id)} is moved into the new Space, so it cannot also be its anchor. Nothing was changed.`,
      details: { reason: 'near_is_member', near: { id, kind: 'node' } },
    })
  }
  const size = workspace.collapsedNodeIds?.includes(id)
    ? getCollapsedNodeSize()
    : { width: node.width, height: node.height }
  return { near: { id, kind: 'node', name: node.title }, rect: { ...node.position, ...size } }
}

/** The four slots beside the anchor, in node `--near`'s side order: right, below, left, above. */
function nearSlots(anchor: Rect, size: { width: number; height: number }) {
  const gap = SPACE_NEAR_GAP
  return [
    { side: 'right' as const, x: anchor.x + anchor.width + gap, y: anchor.y },
    { side: 'below' as const, x: anchor.x, y: anchor.y + anchor.height + gap },
    { side: 'left' as const, x: anchor.x - gap - size.width, y: anchor.y },
    { side: 'above' as const, x: anchor.x, y: anchor.y - gap - size.height },
  ].map(slot => ({ side: slot.side, rect: { x: slot.x, y: slot.y, ...size } }))
}

const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/**
 * Where a new top-level Space of `size` goes beside the anchor: the first side whose rectangle is
 * free of root Spaces (as the canvas shows them) and of nodes it will not own. When no side is
 * free: with members to move in, the right side (the caller's push-away makes room); without, the
 * nearest free slot to the right-hand one, reported as `nearest`.
 */
export function placeSpaceNear(options: {
  workspace: NodeControlWorkspace
  anchor: SpaceNearAnchor
  size: { width: number; height: number }
  /** Nodes the new Space will own: not obstacles. */
  nodeIds: readonly string[]
}): { rect: Rect; side: SpaceNearSide } {
  const { workspace, anchor, size } = options
  const shown = nodeNearSpaceRects(workspace)
  const spaceRects = workspace.spaces
    .filter(space => !space.parentSpaceId)
    .flatMap(space => {
      const rect = shown.get(space.id)
      return rect ? [rect] : []
    })
  const owned = new Set(options.nodeIds)
  const nodes = workspace.nodes.filter(node => !owned.has(node.id))
  const nodeRects = nodes.map(node => ({
    ...node.position,
    width: node.width,
    height: node.height,
  }))
  const slots = nearSlots(anchor.rect, size)
  const free = slots.find(
    slot => ![...spaceRects, ...nodeRects].some(obstacle => overlaps(slot.rect, obstacle)),
  )
  if (free) {
    return free
  }
  if (options.nodeIds.length) {
    return slots[0]
  }
  const nearest = resolveWorkspaceNodesPlacement({
    anchor: { x: slots[0].rect.x, y: slots[0].rect.y },
    size,
    nodes: nodes.map(node => ({
      id: node.id,
      position: node.position,
      data: { width: node.width, height: node.height },
    })),
    spaceRects,
  })
  if (nearest.canPlace) {
    return { rect: { ...nearest.placement, ...size }, side: 'nearest' }
  }
  // Beyond the search radius: level with the anchor, right of everything on the top level.
  const right = Math.max(...[...spaceRects, ...nodeRects].map(rect => rect.x + rect.width))
  return { rect: { x: right + SPACE_NEAR_GAP, y: anchor.rect.y, ...size }, side: 'nearest' }
}
