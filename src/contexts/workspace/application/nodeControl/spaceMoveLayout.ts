import type { GitWorktreeInfo } from '../../../../shared/contracts/dto'
import type { MoveSpaceInput } from '../../../../shared/contracts/dto/spaceLifecycle'
import type { SpaceUpdateFrame } from '../../../../shared/contracts/dto/spaceUpdate'
import { createAppError } from '../../../../shared/errors/appError'
import {
  collectAncestorSpaces,
  collectSpaceSubtree,
  growSpaceAncestors,
  resolveSpaceWorktreeBindings,
  type SpaceOverlapPair,
} from '../../../space/application'
import { getCollapsedNodeSize } from '../../domain/collapsedNodeGeometry'
import type { NodeControlSpace, NodeControlWorkspace } from './nodeControlState'
import {
  findShownSiblingOverlaps,
  guardNodeLayout,
  type NodeLayoutWarning,
} from './nodeLayoutGuard'

/** Same padding the canvas keeps between a child Space and its parent's edge. */
const CHILD_PADDING = 12
/** Gap between a Space placed with `near` and its reference. */
const NEAR_GAP = 24

export interface SpaceMovePlan {
  workspace: NodeControlWorkspace
  space: NodeControlSpace & { rect: SpaceUpdateFrame }
  previousRect: SpaceUpdateFrame
  previousParentSpaceId: string | null
  delta: { dx: number; dy: number }
  movedSpaceIds: string[]
  movedNodeIds: string[]
  resizedSpaceIds: string[]
  overlaps: SpaceOverlapPair[]
  warnings: NodeLayoutWarning[]
  changed: boolean
}

function invalid(debugMessage: string): never {
  throw createAppError('common.invalid_input', { debugMessage })
}

function label(space: { id: string; name: string }): string {
  return `${JSON.stringify(space.name || space.id)} (${space.id})`
}

function rectsEqual(a: SpaceUpdateFrame | null, b: SpaceUpdateFrame | null): boolean {
  return (
    a === b ||
    (!!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height)
  )
}

function resolveReferenceRect(
  workspace: NodeControlWorkspace,
  input: MoveSpaceInput,
  subtreeIds: Set<string>,
  subtreeNodeIds: Set<string>,
): SpaceUpdateFrame | null {
  const near = input.near
  if (!near) {
    return null
  }
  if (near.kind === 'space') {
    const reference = workspace.spaces.find(space => space.id === near.spaceId)
    if (!reference) {
      throw createAppError('space.not_found', {
        debugMessage: `Space ${JSON.stringify(near.spaceId)} for near was not found in this project.`,
      })
    }
    if (subtreeIds.has(reference.id)) {
      invalid('A space cannot be placed near itself or a space inside it.')
    }
    if (!reference.rect) {
      invalid(`Space ${label(reference)} has no canvas boundary to place next to.`)
    }
    return reference.rect
  }
  const node = workspace.nodes.find(candidate => candidate.id === near.nodeId)
  if (!node) {
    throw createAppError('node.not_found', {
      debugMessage: `Node ${JSON.stringify(near.nodeId)} for near was not found in this project.`,
    })
  }
  if (subtreeNodeIds.has(node.id)) {
    invalid('A space cannot be placed near a node it contains.')
  }
  const size = workspace.collapsedNodeIds?.includes(node.id)
    ? getCollapsedNodeSize()
    : { width: node.width, height: node.height }
  return { ...node.position, ...size }
}

function nearCandidates(reference: SpaceUpdateFrame, rect: SpaceUpdateFrame) {
  return [
    { x: reference.x + reference.width + NEAR_GAP, y: reference.y },
    { x: reference.x, y: reference.y + reference.height + NEAR_GAP },
    { x: reference.x - NEAR_GAP - rect.width, y: reference.y },
    { x: reference.x, y: reference.y - NEAR_GAP - rect.height },
  ]
}

function resolveParent(
  workspace: NodeControlWorkspace,
  target: NodeControlSpace,
  input: MoveSpaceInput,
  subtreeIds: Set<string>,
): string | null {
  const to = input.to
  if (!to) {
    return target.parentSpaceId ?? null
  }
  if (to.kind === 'root') {
    return null
  }
  const parent = workspace.spaces.find(space => space.id === to.spaceId)
  if (!parent) {
    throw createAppError('space.not_found', {
      debugMessage: `Destination space ${JSON.stringify(to.spaceId)} was not found in this project.`,
    })
  }
  if (subtreeIds.has(parent.id)) {
    invalid(
      `Space ${label(target)} cannot move into ${parent.id === target.id ? 'itself' : `space ${label(parent)}, which is inside it`}. Nothing was changed.`,
    )
  }
  if (!parent.rect) {
    invalid(`Destination space ${label(parent)} has no canvas boundary. Open it in OpenCove first.`)
  }
  return parent.id
}

/** An ancestor chain holds at most one Space Worktree; nesting must not create a second one. */
function assertSingleWorktreeBoundary(
  spaces: NodeControlSpace[],
  subtreeIds: Set<string>,
  worktrees: GitWorktreeInfo[],
  repoRootPath: string,
): void {
  if (worktrees.length === 0) {
    return
  }
  const bindings = resolveSpaceWorktreeBindings({ spaces, worktrees, repoRootPath })
  const bound = new Map(bindings.map(binding => [binding.space.id, binding.space] as const))
  for (const binding of bindings) {
    if (!subtreeIds.has(binding.space.id)) {
      continue
    }
    const outer = collectAncestorSpaces(spaces, binding.space.id).find(
      ancestor => bound.has(ancestor.id) && !subtreeIds.has(ancestor.id),
    )
    if (outer) {
      invalid(
        `Space Worktree ${label(binding.space)} cannot be nested inside Space Worktree ${label(outer)}: a chain of spaces holds at most one worktree. Nothing was changed.`,
      )
    }
  }
}

function applyMove(
  workspace: NodeControlWorkspace,
  target: NodeControlSpace & { rect: SpaceUpdateFrame },
  parentSpaceId: string | null,
  delta: { dx: number; dy: number },
  subtreeIds: Set<string>,
): NodeControlSpace[] {
  const translated = workspace.spaces.map(space => {
    if (!subtreeIds.has(space.id)) {
      return space
    }
    const rect = space.rect
      ? { ...space.rect, x: space.rect.x + delta.dx, y: space.rect.y + delta.dy }
      : space.rect
    return space.id === target.id ? { ...space, rect, parentSpaceId } : { ...space, rect }
  })
  return growSpaceAncestors(translated, target.id, CHILD_PADDING)
}

function translateNodes(
  workspace: NodeControlWorkspace,
  nodeIds: Set<string>,
  delta: { dx: number; dy: number },
) {
  return delta.dx === 0 && delta.dy === 0
    ? workspace.nodes
    : workspace.nodes.map(node =>
        nodeIds.has(node.id)
          ? { ...node, position: { x: node.position.x + delta.dx, y: node.position.y + delta.dy } }
          : node,
      )
}

/** Commands that work as written: automatic placement first, then the explicit opt-in. */
function spaceMoveOverlapNext(spaceId: string, input: MoveSpaceInput, spaceIds: string[]) {
  const to = input.to
    ? input.to.kind === 'root'
      ? ' --root-canvas'
      : ` --to ${input.to.spaceId}`
    : ''
  const base = `opencove space move --space ${spaceId}${to}`
  const sibling = spaceIds.find(id => id !== spaceId)
  return [
    ...(to ? [base] : []),
    ...(sibling ? [`${base} --near ${sibling}`] : []),
    input.position
      ? `${base} --x ${input.position.x} --y ${input.position.y} --allow-overlap`
      : `${base} --by ${input.by?.dx ?? 0},${input.by?.dy ?? 0} --allow-overlap`,
  ]
}

/**
 * Move a Space with everything in it: descendant Spaces and member nodes keep their offsets, node
 * membership never changes, and the (new) ancestors grow to contain the moved Space. Pure.
 */
export function planSpaceMove(
  workspace: NodeControlWorkspace,
  input: MoveSpaceInput,
  worktrees: GitWorktreeInfo[] = [],
): SpaceMovePlan {
  const target = workspace.spaces.find(space => space.id === input.spaceId)
  if (!target) {
    throw createAppError('space.not_found')
  }
  const targetRect = target.rect
  if (!targetRect) {
    invalid('This space has no canvas boundary. Open it in OpenCove before moving it.')
  }
  const ancestors = collectAncestorSpaces(workspace.spaces, target.id)
  if ((ancestors.at(-1) ?? target).parentSpaceId) {
    invalid('This space has an invalid parent hierarchy. It was not moved.')
  }
  const subtree = collectSpaceSubtree(workspace.spaces, target.id)
  const subtreeIds = new Set(subtree.map(space => space.id))
  const subtreeNodeIds = new Set(subtree.flatMap(space => space.nodeIds))
  const parentSpaceId = resolveParent(workspace, target, input, subtreeIds)
  const reference = resolveReferenceRect(workspace, input, subtreeIds, subtreeNodeIds)
  const positioned = { ...target, rect: targetRect }

  const plan = (delta: { dx: number; dy: number }) => {
    if (
      ![delta.dx, delta.dy, targetRect.x + delta.dx, targetRect.y + delta.dy].every(Number.isFinite)
    ) {
      invalid('The requested position exceeds the supported canvas coordinates.')
    }
    const spaces = applyMove(workspace, positioned, parentSpaceId, delta, subtreeIds)
    const nodes = translateNodes(workspace, subtreeNodeIds, delta)
    const after = { ...workspace, spaces, nodes }
    return { delta, spaces, nodes, overlaps: findShownSiblingOverlaps(workspace, after) }
  }
  const slotsAround = (rect: SpaceUpdateFrame) =>
    nearCandidates(rect, targetRect).map(point =>
      plan({ dx: point.x - targetRect.x, dy: point.y - targetRect.y }),
    )

  const explicit = !!input.position || !!input.by
  let chosen
  if (reference) {
    const attempts = slotsAround(reference)
    chosen = attempts.find(attempt => attempt.overlaps.length === 0) ?? attempts[0]
  } else if (input.position) {
    chosen = plan({ dx: input.position.x - targetRect.x, dy: input.position.y - targetRect.y })
  } else {
    chosen = plan(input.by ? { ...input.by } : { dx: 0, dy: 0 })
    // A plain reparent is automatic placement: in place when that is free, else beside the
    // former parent (an un-nested child would otherwise always overlap it).
    const formerParent = workspace.spaces.find(space => space.id === target.parentSpaceId)
    const besideFormerParent = (formerParent?.parentSpaceId ?? null) === parentSpaceId
    if (!input.by && chosen.overlaps.length && besideFormerParent && formerParent?.rect) {
      chosen = slotsAround(formerParent.rect).find(attempt => !attempt.overlaps.length) ?? chosen
    }
  }
  const warnings = guardNodeLayout({
    before: workspace,
    after: { ...workspace, spaces: chosen.spaces, nodes: chosen.nodes },
    explicit,
    allowOverlap: input.allowOverlap,
    next: spaceIds => spaceMoveOverlapNext(target.id, input, spaceIds),
  })

  if (parentSpaceId !== (target.parentSpaceId ?? null)) {
    assertSingleWorktreeBoundary(chosen.spaces, subtreeIds, worktrees, workspace.path)
  }

  const { delta, spaces, nodes } = chosen
  const movedNodeIds = [...subtreeNodeIds].filter(id =>
    workspace.nodes.some(node => node.id === id),
  )
  const previousById = new Map(workspace.spaces.map(space => [space.id, space] as const))
  const resizedSpaceIds = spaces
    .filter(
      space =>
        !subtreeIds.has(space.id) &&
        !rectsEqual(previousById.get(space.id)?.rect ?? null, space.rect),
    )
    .map(space => space.id)
  const moved = spaces.find(space => space.id === target.id)!
  return {
    workspace: { ...workspace, spaces, nodes },
    space: { ...moved, rect: moved.rect! },
    previousRect: targetRect,
    previousParentSpaceId: target.parentSpaceId ?? null,
    delta,
    movedSpaceIds: subtree.map(space => space.id),
    movedNodeIds,
    resizedSpaceIds,
    overlaps: chosen.overlaps,
    warnings,
    changed:
      delta.dx !== 0 ||
      delta.dy !== 0 ||
      parentSpaceId !== (target.parentSpaceId ?? null) ||
      resizedSpaceIds.length > 0,
  }
}
