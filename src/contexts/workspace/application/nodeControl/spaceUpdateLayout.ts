import type { UpdateSpaceInput } from '../../../../shared/contracts/dto/spaceUpdate'
import { createAppError } from '../../../../shared/errors/appError'
import { collectAncestorSpaces } from '../../../space/application/spaceTree'
import type { NodeControlWorkspace } from './nodeControlState'
import { guardNodeLayout } from './nodeLayoutGuard'
import { GROW_LIMITED_WARNING, planSpaceGrow } from './spaceGrowLimits'
import { ancestorsGrown, assertFiniteRect, fitSpacePath } from './spacePathFit'

const SIDES = ['left', 'top', 'right', 'bottom'] as const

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
  // A grow where no side has room writes no frame: nothing changes, not even a refit.
  const noRoom = growth !== null && SIDES.every(side => growth.grown[side] === 0)
  const frame = growth ? (noRoom ? undefined : growth.frame) : input.frame
  if (frame || (input.grow !== undefined && !noRoom)) {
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
    spaces = fitSpacePath({ ...workspace, spaces }, target.id, requested)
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
    ...(frame ? { ancestorsGrown: ancestorsGrown(workspace, after, target.id) } : {}),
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
