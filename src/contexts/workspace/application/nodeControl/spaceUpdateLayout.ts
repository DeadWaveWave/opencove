import type {
  SpaceUpdateFrame,
  UpdateSpaceInput,
} from '../../../../shared/contracts/dto/spaceUpdate'
import { createAppError } from '../../../../shared/errors/appError'
import { collectAncestorSpaces } from '../../../space/application/spaceTree'
import {
  expandRectToContain,
  growSpaceAncestors,
} from '../../../space/application/spaceGeometryGrowth'
import { getCollapsedNodeSize } from '../../domain/collapsedNodeGeometry'
import { SPACE_NODE_PADDING } from '../../domain/workspaceSpaceLayout'
import type { NodeControlWorkspace } from './nodeControlState'
import { guardNodeLayout } from './nodeLayoutGuard'
import { CHILD_PADDING, GROW_LIMITED_WARNING, planSpaceGrow } from './spaceGrowLimits'

function assertFiniteRect(rect: SpaceUpdateFrame): void {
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

/** Adjust only the target and ancestor boundaries; all contents keep their geometry. */
export function planSpaceUpdate(workspace: NodeControlWorkspace, input: UpdateSpaceInput) {
  const target = workspace.spaces.find(space => space.id === input.spaceId)
  if (!target) {
    throw createAppError('space.not_found')
  }
  let spaces = workspace.spaces.map(space =>
    space.id === target.id
      ? {
          ...space,
          name: input.name ?? space.name,
          labelColor: input.labelColor !== undefined ? input.labelColor : space.labelColor,
        }
      : space,
  )
  const growth =
    input.grow !== undefined && target.rect
      ? planSpaceGrow(workspace, target.id, input.grow, input.allowOverlap === true)
      : null
  const frame = growth ? growth.frame : input.frame
  if (frame || input.grow !== undefined) {
    if (!target.rect) {
      throw createAppError('common.invalid_input', {
        debugMessage:
          'This space has no canvas boundary. Open it in OpenCove before changing its frame.',
      })
    }
    const ancestors = collectAncestorSpaces(spaces, target.id)
    if ((ancestors.at(-1) ?? target).parentSpaceId) {
      throw createAppError('common.invalid_input', {
        debugMessage: 'This space has an invalid parent hierarchy. Its frame was not changed.',
      })
    }
    const requested = { ...target.rect, ...frame }
    assertFiniteRect(requested)
    spaces = spaces.map(space => (space.id === target.id ? { ...space, rect: requested } : space))
    const nodeById = new Map(workspace.nodes.map(node => [node.id, node]))
    const collapsedNodeIds = new Set(workspace.collapsedNodeIds ?? [])
    const pathSpaceIds = new Set([target.id, ...ancestors.map(space => space.id)])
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
      let rect = space.rect
      for (const id of space.nodeIds) {
        const node = nodeById.get(id)
        if (node) {
          rect = expandRectToContain(
            rect,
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
          rect = expandRectToContain(rect, child.rect, CHILD_PADDING)
        }
      }
      assertFiniteRect(rect)
      return { ...space, rect }
    })
    spaces = growSpaceAncestors(spaces, target.id, CHILD_PADDING)
    for (const space of spaces) {
      if (pathSpaceIds.has(space.id) && space.rect) {
        assertFiniteRect(space.rect)
      }
    }
  }
  const after = { ...workspace, spaces }
  // `--near` only a sibling of the Space: an ancestor already contains it, and a Space at another
  // level is not where a move keeps it.
  const siblingIds = new Set(
    workspace.spaces
      .filter(space => (space.parentSpaceId ?? null) === (target.parentSpaceId ?? null))
      .map(space => space.id),
  )
  const space = spaces.find(candidate => candidate.id === target.id)!
  const warnings: string[] = frame
    ? guardNodeLayout({
        before: workspace,
        after,
        // Every frame value is the caller's: a boundary update has no automatic placement.
        explicit: true,
        allowOverlap: input.allowOverlap,
        next: spaceIds =>
          spaceUpdateOverlapNext(
            target.id,
            input,
            spaceIds.filter(id => siblingIds.has(id)),
          ),
      })
    : []
  // A grow that got less than asked on some side is a warning; one where nothing could grow
  // changes nothing (the update reports `changed: false` with the same limits).
  const limited = growth !== null && growth.limitedBy.length > 0
  return {
    workspace: after,
    space,
    warnings: limited ? [...warnings, GROW_LIMITED_WARNING] : warnings,
    ...(growth ? { grown: growth.grown, limitedBy: growth.limitedBy } : {}),
  }
}

/** Automatic placement first (it never overlaps when a free slot exists), then the opt-in. */
function spaceUpdateOverlapNext(spaceId: string, input: UpdateSpaceInput, spaceIds: string[]) {
  const sibling = spaceIds.find(id => id !== spaceId)
  const frame =
    input.grow !== undefined
      ? ` --grow ${input.grow}`
      : (['x', 'y', 'width', 'height'] as const)
          .filter(key => input.frame?.[key] !== undefined)
          .map(key => ` --${key} ${input.frame![key]}`)
          .join('')
  return [
    ...(sibling ? [`opencove space move --space ${spaceId} --near ${sibling}`] : []),
    `opencove space update --space ${spaceId}${frame} --allow-overlap`,
  ]
}
