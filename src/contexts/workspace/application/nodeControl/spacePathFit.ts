import type { SpaceGrownRow } from '../../../../shared/contracts/dto'
import type { SpaceUpdateFrame } from '../../../../shared/contracts/dto/spaceUpdate'
import { createAppError } from '../../../../shared/errors/appError'
import {
  collectAncestorSpaces,
  expandRectToContain,
  growSpaceAncestors,
} from '../../../space/application'
import { getCollapsedNodeSize } from '../../domain/collapsedNodeGeometry'
import { SPACE_NODE_PADDING } from '../../domain/workspaceSpaceLayout'
import type { NodeControlSpace, NodeControlWorkspace } from './nodeControlState'

/** The margin an ancestor Space keeps around a child Space when it grows to contain it. */
export const CHILD_PADDING = 12

export function assertFiniteRect(rect: SpaceUpdateFrame): void {
  if (
    ![rect.x, rect.y, rect.width, rect.height, rect.x + rect.width, rect.y + rect.height].every(
      Number.isFinite,
    ) ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    throw createAppError('common.invalid_input', {
      debugMessage: 'The requested space frame exceeds the supported canvas coordinates.',
    })
  }
}

/**
 * The Spaces after `spaceId` takes `rect`, as `space update` writes them: the Space and each
 * ancestor first grow to hold their own nodes (canvas padding) and their other child Spaces
 * (CHILD_PADDING), then the changed path propagates up through the shared helper. The one
 * function both the grow plan and the write use, so the plan checks exactly what is written.
 */
export function fitSpacePath(
  workspace: NodeControlWorkspace,
  spaceId: string,
  rect: SpaceUpdateFrame,
): NodeControlSpace[] {
  const ancestors = collectAncestorSpaces(workspace.spaces, spaceId)
  let spaces = workspace.spaces.map(space => (space.id === spaceId ? { ...space, rect } : space))
  const nodeById = new Map(workspace.nodes.map(node => [node.id, node]))
  const collapsedNodeIds = new Set(workspace.collapsedNodeIds ?? [])
  const pathSpaceIds = new Set([spaceId, ...ancestors.map(space => space.id)])
  // Fit independent contents first; only the shared helper propagates the changed path.
  spaces = spaces.map(space => {
    if (!pathSpaceIds.has(space.id)) {
      return space
    }
    if (!space.rect) {
      throw createAppError('common.invalid_input', {
        debugMessage:
          'An ancestor space has no canvas boundary. Open it in OpenCove before changing this frame.',
      })
    }
    let fitted = space.rect
    for (const id of space.nodeIds) {
      const node = nodeById.get(id)
      if (node) {
        fitted = expandRectToContain(
          fitted,
          {
            ...node.position,
            ...(collapsedNodeIds.has(node.id)
              ? getCollapsedNodeSize()
              : { width: node.width, height: node.height }),
          },
          SPACE_NODE_PADDING,
        )
      }
    }
    for (const child of spaces) {
      if (child.parentSpaceId === space.id && !pathSpaceIds.has(child.id)) {
        if (!child.rect) {
          throw createAppError('common.invalid_input', {
            debugMessage: `Cannot update this frame because child space ${JSON.stringify(child.name || child.id)} (${child.id}) has no saved canvas boundary.`,
          })
        }
        fitted = expandRectToContain(fitted, child.rect, CHILD_PADDING)
      }
    }
    assertFiniteRect(fitted)
    return { ...space, rect: fitted }
  })
  spaces = growSpaceAncestors(spaces, spaceId, CHILD_PADDING)
  for (const space of spaces) {
    if (pathSpaceIds.has(space.id) && space.rect) {
      assertFiniteRect(space.rect)
    }
  }
  return spaces
}

/**
 * The ancestors of `spaceId` whose boundary changed between `before` and `after`, outermost last:
 * the Spaces that grew along with it (one shape for `space update` and `space create --in`).
 */
export function ancestorsGrown(
  before: NodeControlWorkspace,
  after: NodeControlWorkspace,
  spaceId: string,
): SpaceGrownRow[] {
  const beforeById = new Map(before.spaces.map(space => [space.id, space.rect]))
  return collectAncestorSpaces(after.spaces, spaceId).flatMap(space => {
    const from = beforeById.get(space.id)
    const to = space.rect
    return from &&
      to &&
      (from.x !== to.x || from.y !== to.y || from.width !== to.width || from.height !== to.height)
      ? [{ id: space.id, name: space.name, from, to }]
      : []
  })
}
