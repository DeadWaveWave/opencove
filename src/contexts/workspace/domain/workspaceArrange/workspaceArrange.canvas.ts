import type { StandardWindowSizeBucket } from '../../../settings/domain/agentSettings'
import type { Size } from '../workspaceNodeSizing'
import { computeSpaceRectFromNodes, SPACE_CAPTION_CLEARANCE_PX } from '../workspaceSpaceLayout'
import { computeBoundingRect, snapDown, type Rect } from './workspaceArrange.flowPacking'
import type { PlacementCandidate } from './workspaceArrange.canvasPacking'
import {
  dedupePlacementCandidates,
  resolveAspectPenalty,
  resolveCanvasSectionPlacementCandidates,
  resolveSectionWrapWidthCandidates,
  resolveViewportFitExtent,
  translatePlacementCandidate,
} from './workspaceArrange.canvasPacking'
import {
  createArrangeItemsForCanvasSpaces,
  type WorkspaceArrangeItem,
} from './workspaceArrange.ordering'
import {
  createWorkspaceArrangeSemanticFlowItems,
  createWorkspaceArrangeSemanticGroups,
  resolveWorkspaceArrangeSemanticGridPlacements,
  resolveWorkspaceArrangeSemanticNodePlacements,
} from './workspaceArrange.semantic'
import {
  computeOwnedNodeIdSet,
  resolveArrangeStyle,
  WORKSPACE_ARRANGE_GAP_PX,
  WORKSPACE_ARRANGE_GRID_PX,
  type WorkspaceArrangeNode,
  type WorkspaceArrangeResult,
  type WorkspaceArrangeSpace,
  type WorkspaceArrangeStyle,
} from './workspaceArrange.shared'
import { resolveViewportAspectRatio } from './workspaceArrange.viewport'
import { createArrangeSpaceTree, resolveArrangeRootSpaceId } from './workspaceArrange.nesting'
import {
  resolveCanonicalBucketCellSize,
  WORKSPACE_CANONICAL_GUTTER_PX,
} from '../workspaceNodeSizing'
import { normalizeWorkspaceNodesToCanonicalSizing } from './workspaceArrange.canonicalSizing'
import { arrangeWithCardBlocks, resolveArrangeSpaceMinSize } from './workspaceArrange.cardBlocks'
import { MAX_GRID_COLUMNS } from './workspaceArrange.gridPacking'

const SECTION_PACKING_ASPECT_EPSILON = 0.01
/**
 * How much smaller a side-by-side composition must make the canvas before it replaces the default
 * reading order (Spaces above root windows): its fit extent is scored this much larger.
 */
const SIDE_BY_SIDE_COMPOSITION_PENALTY = 1.1

type CanvasComposition = 'stacked' | 'sideBySide'

interface ScoredCanvasComposition {
  spaceCandidate: PlacementCandidate
  rootCandidate: PlacementCandidate
  rootOffset: { x: number; y: number }
  bounding: Rect
  score: number
  area: number
  aspectPenalty: number
}

/**
 * Picks how the Space section and the root-window section are packed and composed. A layout is
 * scored by the zoom that fits it in the viewport (its fit extent), then by the area it spans, so a
 * frame whose aspect matches the viewport but stands mostly empty no longer wins.
 */
function resolveBestCanvasComposition({
  spaceCandidates,
  rootCandidates,
  start,
  sectionGap,
  targetAspect,
}: {
  spaceCandidates: PlacementCandidate[]
  rootCandidates: PlacementCandidate[]
  start: { x: number; y: number }
  sectionGap: number
  targetAspect: number
}): {
  spacePlacements: Map<string, { x: number; y: number }>
  rootPlacements: Map<string, { x: number; y: number }>
} | null {
  let best: ScoredCanvasComposition | null = null

  for (const spaceCandidate of spaceCandidates) {
    const spaceSize = spaceCandidate.bounding
    const hasSpaces = spaceSize.width > 0 && spaceSize.height > 0

    for (const rootCandidate of rootCandidates) {
      const rootSize = rootCandidate.bounding
      const hasRoots = rootSize.width > 0 && rootSize.height > 0
      const compositions: CanvasComposition[] =
        hasSpaces && hasRoots ? ['stacked', 'sideBySide'] : ['stacked']

      for (const composition of compositions) {
        const rootOffset =
          !hasSpaces || !hasRoots
            ? { x: 0, y: 0 }
            : composition === 'stacked'
              ? { x: 0, y: spaceSize.height + sectionGap }
              : { x: spaceSize.width + sectionGap, y: 0 }
        const bounding = computeBoundingRect([
          ...(hasSpaces
            ? [{ ...spaceSize, x: start.x + spaceSize.x, y: start.y + spaceSize.y }]
            : []),
          ...(hasRoots
            ? [
                {
                  ...rootSize,
                  x: start.x + rootOffset.x + rootSize.x,
                  y: start.y + rootOffset.y + rootSize.y,
                },
              ]
            : []),
        ]) ?? { x: start.x, y: start.y, width: 0, height: 0 }
        const fitExtent = resolveViewportFitExtent(bounding, targetAspect)
        const scored: ScoredCanvasComposition = {
          spaceCandidate,
          rootCandidate,
          rootOffset,
          bounding,
          score:
            composition === 'sideBySide' ? fitExtent * SIDE_BY_SIDE_COMPOSITION_PENALTY : fitExtent,
          area: bounding.width * bounding.height,
          aspectPenalty: resolveAspectPenalty(
            bounding.height > 0 ? bounding.width / bounding.height : Number.POSITIVE_INFINITY,
            targetAspect,
          ),
        }

        if (!best || compareCanvasCompositions(scored, best) < 0) {
          best = scored
        }
      }
    }
  }

  if (!best) {
    return null
  }

  return {
    spacePlacements: translatePlacementCandidate(best.spaceCandidate, start).placements,
    rootPlacements: translatePlacementCandidate(best.rootCandidate, {
      x: start.x + best.rootOffset.x,
      y: start.y + best.rootOffset.y,
    }).placements,
  }
}

function compareCanvasCompositions(
  left: ScoredCanvasComposition,
  right: ScoredCanvasComposition,
): number {
  if (left.score !== right.score) {
    return left.score - right.score
  }

  if (left.area !== right.area) {
    return left.area - right.area
  }

  if (Math.abs(left.aspectPenalty - right.aspectPenalty) > SECTION_PACKING_ASPECT_EPSILON) {
    return left.aspectPenalty - right.aspectPenalty
  }

  if (left.bounding.height !== right.bounding.height) {
    return left.bounding.height - right.bounding.height
  }

  return left.bounding.width - right.bounding.width
}

/**
 * Arranges the root canvas: its Spaces as blocks and its own windows. The collapsed windows in
 * `cardNodeIds` take part as cards: the root's own as one block (workspaceArrange.cardBlocks).
 */
export function arrangeWorkspaceCanvas<
  N extends WorkspaceArrangeNode,
  S extends WorkspaceArrangeSpace,
>(
  input: Parameters<typeof arrangeWorkspaceCanvasLayout<N, S>>[0] & {
    cardNodeIds?: ReadonlySet<string>
  },
): WorkspaceArrangeResult<N, S> {
  const { cardNodeIds, ...layout } = input
  return arrangeWithCardBlocks(
    {
      nodes: layout.nodes,
      spaces: layout.spaces,
      cardNodeIds,
      scope: { kind: 'root' },
      alignCanonicalSizes: resolveArrangeStyle(layout.style).alignCanonicalSizes,
      standardWindowSizeBucket: layout.standardWindowSizeBucket,
    },
    (nodes, spaces) => arrangeWorkspaceCanvasLayout({ ...layout, nodes, spaces }),
  )
}

/** The arrange of the root canvas, every window at the size its data gives. */
export function arrangeWorkspaceCanvasLayout<
  N extends WorkspaceArrangeNode,
  S extends WorkspaceArrangeSpace,
>({
  nodes,
  spaces,
  wrapWidth,
  viewport,
  standardWindowSizeBucket,
  style,
  gap = WORKSPACE_ARRANGE_GAP_PX,
  grid = WORKSPACE_ARRANGE_GRID_PX,
}: {
  nodes: N[]
  spaces: S[]
  wrapWidth: number
  viewport?: Partial<Size>
  standardWindowSizeBucket?: StandardWindowSizeBucket
  style?: WorkspaceArrangeStyle
  gap?: number
  grid?: number
}): WorkspaceArrangeResult<N, S> {
  const resolvedStyle = resolveArrangeStyle(style)
  const ownedNodeIdSet = computeOwnedNodeIdSet(spaces)
  const rootNodeIdSet = new Set(
    nodes.filter(node => !ownedNodeIdSet.has(node.id)).map(node => node.id),
  )
  const canonicalBucket = resolvedStyle.alignCanonicalSizes
    ? (standardWindowSizeBucket ?? 'regular')
    : 'regular'
  const canonicalSizingNormalized = normalizeWorkspaceNodesToCanonicalSizing({
    nodes,
    enabled: resolvedStyle.alignCanonicalSizes,
    nodeIdSet: rootNodeIdSet,
    bucket: canonicalBucket,
  })
  const nodesWithStandardSizing = canonicalSizingNormalized.nodes

  const nodeById = new Map(nodesWithStandardSizing.map(node => [node.id, node]))
  // Only root Spaces are blocks; a child Space moves with its root as one rigid subtree.
  const tree = createArrangeSpaceTree(spaces)
  const isRootSpace = (space: S): boolean => (tree.parentIdById.get(space.id) ?? null) === null

  let didSpaceFitChange = false
  const fittedSpaces = spaces.map(space => {
    if (resolvedStyle.spaceFit === 'keep' || !isRootSpace(space)) {
      return space
    }

    const ownedNodes = space.nodeIds
      .map(nodeId => nodeById.get(nodeId))
      .filter((node): node is N => Boolean(node))
    const childRects = (tree.childrenById.get(space.id) ?? []).flatMap(child =>
      child.rect ? [child.rect] : [],
    )

    if (ownedNodes.length === 0 && childRects.length === 0) {
      return space
    }

    const required = computeSpaceRectFromNodes(
      [
        ...ownedNodes.map(node => ({
          x: node.position.x,
          y: node.position.y,
          width: node.data.width,
          height: node.data.height,
        })),
        ...childRects,
      ],
      resolveArrangeSpaceMinSize(ownedNodes, childRects.length),
    )

    if (!space.rect) {
      didSpaceFitChange = true
      return { ...space, rect: required }
    }

    const nextRect = required
    if (
      nextRect.x === space.rect.x &&
      nextRect.y === space.rect.y &&
      nextRect.width === space.rect.width &&
      nextRect.height === space.rect.height
    ) {
      return space
    }

    didSpaceFitChange = true
    return { ...space, rect: nextRect }
  })

  // Empty Spaces go last. A Space's caption straddles its top edge, so a Space keeps a caption's
  // room below it: the Space under it does not touch it.
  const isEmptySpace = (id: string): boolean =>
    (fittedSpaces.find(space => space.id === id)?.nodeIds.length ?? 0) === 0 &&
    (tree.childrenById.get(id)?.length ?? 0) === 0
  const orderedSpaceItems = createArrangeItemsForCanvasSpaces({
    nodes: nodesWithStandardSizing,
    spaces: fittedSpaces.filter(isRootSpace),
    order: resolvedStyle.order,
  })
  const spaceItems = [
    ...orderedSpaceItems.filter(item => !isEmptySpace(item.id)),
    ...orderedSpaceItems.filter(item => isEmptySpace(item.id)),
  ].map(item => ({
    ...item,
    rect: { ...item.rect, height: item.rect.height + SPACE_CAPTION_CLEARANCE_PX },
  }))
  const rootGroups = createWorkspaceArrangeSemanticGroups({
    nodes: nodesWithStandardSizing.filter(node => rootNodeIdSet.has(node.id)),
    order: resolvedStyle.order,
  })
  const rootItems: WorkspaceArrangeItem[] = rootGroups.map(group => ({
    key: group.key,
    kind: 'node',
    id: group.key,
    rect: group.rect,
    createdAt: group.createdAt,
    kindRank: group.kindRank,
    area: group.area,
  }))
  const items: WorkspaceArrangeItem[] = [...spaceItems, ...rootItems]

  const bounding = computeBoundingRect(items.map(item => item.rect))
  if (!bounding) {
    return { nodes, spaces, warnings: [], didChange: false }
  }

  const start = { x: snapDown(bounding.x, grid), y: snapDown(bounding.y, grid) }
  const effectiveWrapWidth = snapDown(wrapWidth, grid)
  const packingGap = Math.round(gap / 2)
  const sectionGap = gap
  const targetAspect = resolveViewportAspectRatio(viewport)
  const relativeSpaceCandidates = resolveCanvasSectionPlacementCandidates({
    items: spaceItems,
    start: { x: 0, y: 0 },
    wrapWidth: effectiveWrapWidth,
    gap: packingGap,
    packing: 'dense',
    targetAspect,
  })
  const semanticGroupGap = resolvedStyle.alignCanonicalSizes
    ? WORKSPACE_CANONICAL_GUTTER_PX
    : packingGap
  const rootFlowItems = createWorkspaceArrangeSemanticFlowItems({
    groups: rootGroups,
    gap: semanticGroupGap,
  })
  const rootFlowArrangeItems: WorkspaceArrangeItem[] = rootFlowItems.map(item => ({
    key: item.id,
    kind: 'node',
    id: item.id,
    rect: { x: 0, y: 0, width: item.width, height: item.height },
    createdAt: null,
    kindRank: 0,
    area: item.width * item.height,
  }))
  const rootFlowWrapWidth = Math.max(
    effectiveWrapWidth,
    rootFlowArrangeItems.length > 0
      ? Math.max(...rootFlowArrangeItems.map(item => item.rect.width))
      : effectiveWrapWidth,
  )
  const relativeRootCandidates = (() => {
    if (!resolvedStyle.alignCanonicalSizes) {
      return resolveCanvasSectionPlacementCandidates({
        items: rootFlowArrangeItems,
        start: { x: 0, y: 0 },
        wrapWidth: rootFlowWrapWidth,
        gap: packingGap,
        targetAspect,
      })
    }

    const MAX_CANONICAL_COLUMNS = MAX_GRID_COLUMNS
    const cell = resolveCanonicalBucketCellSize(canonicalBucket)
    const strideWidth = Math.max(1, cell.width) + WORKSPACE_CANONICAL_GUTTER_PX
    const maxColumnsByWrap = Math.max(
      1,
      Math.floor((effectiveWrapWidth + WORKSPACE_CANONICAL_GUTTER_PX) / strideWidth),
    )
    const wrapWidthCandidates = resolveSectionWrapWidthCandidates({
      items: rootFlowArrangeItems,
      wrapWidth: rootFlowWrapWidth,
      gap: WORKSPACE_CANONICAL_GUTTER_PX,
      targetAspect,
    })
    const maxColumnsByCandidates =
      wrapWidthCandidates.length > 0
        ? Math.max(
            1,
            ...wrapWidthCandidates.map(candidateWrapWidth =>
              Math.floor((candidateWrapWidth + WORKSPACE_CANONICAL_GUTTER_PX) / strideWidth),
            ),
          )
        : maxColumnsByWrap
    const maxRootItemWidth =
      rootFlowArrangeItems.length > 0
        ? Math.max(...rootFlowArrangeItems.map(item => item.rect.width))
        : 0
    const rootTotalArea = rootFlowArrangeItems.reduce(
      (sum, item) => sum + item.rect.width * item.rect.height,
      0,
    )
    const estimatedRootWidth = Math.round(
      Math.sqrt(Math.max(rootTotalArea, maxRootItemWidth * maxRootItemWidth) * targetAspect),
    )
    const rawIdealColumns =
      estimatedRootWidth > 0
        ? Math.max(
            1,
            Math.floor((estimatedRootWidth + WORKSPACE_CANONICAL_GUTTER_PX) / strideWidth),
          )
        : maxColumnsByWrap
    const maxColumnsLimit = Math.min(
      MAX_CANONICAL_COLUMNS,
      Math.max(maxColumnsByWrap, rawIdealColumns, maxColumnsByCandidates),
    )
    const idealColumns = Math.max(1, Math.min(maxColumnsLimit, rawIdealColumns))
    const maxColumnCandidates = new Set<number>([
      1,
      maxColumnsByWrap,
      idealColumns,
      maxColumnsLimit,
    ])

    for (const candidateWrapWidth of wrapWidthCandidates) {
      const maxColumns = Math.max(
        1,
        Math.min(
          maxColumnsLimit,
          Math.floor((candidateWrapWidth + WORKSPACE_CANONICAL_GUTTER_PX) / strideWidth),
        ),
      )
      maxColumnCandidates.add(maxColumns)
    }

    const candidates = [...maxColumnCandidates]
      .sort((left, right) => left - right)
      .map(maxColumns =>
        resolveWorkspaceArrangeSemanticGridPlacements({
          groups: rootGroups,
          start: { x: 0, y: 0 },
          cell,
          gap: WORKSPACE_CANONICAL_GUTTER_PX,
          targetAspect,
          maxColumns,
        }),
      )
      .filter((candidate): candidate is NonNullable<typeof candidate> => candidate !== null)
      .map(candidate => ({
        placements: new Map([...candidate.placements.entries()]),
        bounding: candidate.bounding,
      }))

    if (candidates.length === 0) {
      return resolveCanvasSectionPlacementCandidates({
        items: rootFlowArrangeItems,
        start: { x: 0, y: 0 },
        wrapWidth: rootFlowWrapWidth,
        gap: packingGap,
        targetAspect,
      })
    }

    return dedupePlacementCandidates(candidates)
  })()
  const bestCanvasLayout = resolveBestCanvasComposition({
    spaceCandidates: relativeSpaceCandidates,
    rootCandidates: relativeRootCandidates,
    start,
    sectionGap,
    targetAspect,
  })
  const spacePlacements =
    bestCanvasLayout?.spacePlacements ?? new Map<string, { x: number; y: number }>()
  const rootPlacements =
    bestCanvasLayout?.rootPlacements ?? new Map<string, { x: number; y: number }>()

  const spaceDeltaById = new Map<string, { dx: number; dy: number }>()
  for (const item of spaceItems) {
    const placed = spacePlacements.get(item.key)
    if (!placed) {
      continue
    }

    const dx = placed.x - item.rect.x
    const dy = placed.y - item.rect.y
    if (dx === 0 && dy === 0) {
      continue
    }

    spaceDeltaById.set(item.id, { dx, dy })
  }

  const nodePlacementById = new Map<string, { x: number; y: number }>()
  const semanticNodePlacements = resolveWorkspaceArrangeSemanticNodePlacements({
    groups: rootGroups,
    groupPlacements: rootPlacements,
    gap: semanticGroupGap,
  })
  for (const [nodeId, placement] of semanticNodePlacements.entries()) {
    nodePlacementById.set(nodeId, placement)
  }

  const owningSpaceIdByNodeId = new Map<string, string>()
  for (const space of fittedSpaces) {
    for (const nodeId of space.nodeIds) {
      if (!owningSpaceIdByNodeId.has(nodeId)) {
        owningSpaceIdByNodeId.set(nodeId, space.id)
      }
    }
  }

  let didChange = false
  const nextNodes = nodesWithStandardSizing.map(node => {
    const rootPlacement = nodePlacementById.get(node.id)
    if (rootPlacement) {
      if (node.position.x === rootPlacement.x && node.position.y === rootPlacement.y) {
        return node
      }

      didChange = true
      return {
        ...node,
        position: { x: rootPlacement.x, y: rootPlacement.y },
      }
    }

    const owningSpaceId = owningSpaceIdByNodeId.get(node.id) ?? null
    const delta = owningSpaceId
      ? (spaceDeltaById.get(resolveArrangeRootSpaceId(tree, owningSpaceId)) ?? null)
      : null
    if (!delta) {
      return node
    }

    const nextPosition = {
      x: node.position.x + delta.dx,
      y: node.position.y + delta.dy,
    }

    if (node.position.x === nextPosition.x && node.position.y === nextPosition.y) {
      return node
    }

    didChange = true
    return {
      ...node,
      position: nextPosition,
    }
  })

  const didSpaceMove = spaceDeltaById.size > 0
  const nextSpaces = didSpaceMove
    ? fittedSpaces.map(space => {
        if (!space.rect) {
          return space
        }

        const delta = spaceDeltaById.get(resolveArrangeRootSpaceId(tree, space.id))
        if (!delta) {
          return space
        }

        didChange = true
        return {
          ...space,
          rect: {
            ...space.rect,
            x: space.rect.x + delta.dx,
            y: space.rect.y + delta.dy,
          },
        }
      })
    : fittedSpaces

  const didChangeFromFitOrSizing = canonicalSizingNormalized.didChange || didSpaceFitChange
  const spacesOut = didSpaceFitChange || didSpaceMove ? nextSpaces : spaces

  return didChange || didChangeFromFitOrSizing
    ? { nodes: nextNodes, spaces: spacesOut, warnings: [], didChange: true }
    : { nodes, spaces, warnings: [], didChange: false }
}
