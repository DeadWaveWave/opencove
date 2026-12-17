import type { StandardWindowSizeBucket } from '../../../settings/domain/agentSettings'
import { OpenCoveAppError } from '../../../../shared/errors/appError'
import { arrangeTooLargeError } from './workspaceArrange.gridPacking'
import type { Size } from '../workspaceNodeSizing'
import { computeSpaceRectFromNodes, SPACE_NODE_PADDING } from '../workspaceSpaceLayout'
import {
  resolveBoundedFlowPacking,
  resolveFlowPacking,
  stableRectSort,
  type FlowItem,
  type Rect,
} from './workspaceArrange.flowPacking'
import {
  createArrangeSpaceTree,
  growArrangeAncestors,
  translateArrangeSubtrees,
  type ArrangeDelta,
} from './workspaceArrange.nesting'
import {
  createWorkspaceArrangeSemanticFlowItems,
  createWorkspaceArrangeSemanticGroups,
  resolveWorkspaceArrangeSemanticGridPlacements,
  resolveWorkspaceArrangeSemanticNodePlacements,
  type WorkspaceArrangeSemanticGroup,
} from './workspaceArrange.semantic'
import { resolveViewportAspectRatio } from './workspaceArrange.viewport'
import {
  resolveArrangeStyle,
  WORKSPACE_ARRANGE_GAP_PX,
  WORKSPACE_ARRANGE_PADDING_PX,
  type WorkspaceArrangeNode,
  type WorkspaceArrangeResult,
  type WorkspaceArrangeSpace,
  type WorkspaceArrangeSpaceFit,
  type WorkspaceArrangeStyle,
} from './workspaceArrange.shared'
import {
  resolveCanonicalBucketCellSize,
  WORKSPACE_CANONICAL_GUTTER_PX,
} from '../workspaceNodeSizing'
import { normalizeWorkspaceNodesToCanonicalSizing } from './workspaceArrange.canonicalSizing'
import { arrangeWithCardBlocks, resolveArrangeSpaceMinSize } from './workspaceArrange.cardBlocks'
import { MAX_GRID_COLUMNS } from './workspaceArrange.gridPacking'

const SPACE_CANONICAL_PACKING_AREA_TOLERANCE = 1.4

function resolvePreferredFlowWrapWidth({
  items,
  targetAspect,
}: {
  items: Array<{ width: number; height: number }>
  targetAspect: number
}): number {
  if (items.length === 0) {
    return 0
  }

  const maxItemWidth = Math.max(...items.map(item => item.width))
  const totalArea = items.reduce((sum, item) => sum + item.width * item.height, 0)
  const safeAspect =
    Number.isFinite(targetAspect) && targetAspect > 0 ? targetAspect : resolveViewportAspectRatio()
  const estimatedWidth = Math.round(
    Math.sqrt(Math.max(totalArea, maxItemWidth * maxItemWidth) * safeAspect),
  )

  return Math.max(maxItemWidth, estimatedWidth)
}

/** Today's packing of a Space's own windows into its content rect; null when they do not fit. */
function resolveSpaceNodeGroupPlacements({
  innerRect,
  semanticGroups,
  semanticFlowItems,
  effectiveGap,
  spaceFit,
  canonicalBucket,
  viewport,
  contentMinSize,
}: {
  innerRect: Rect
  semanticGroups: WorkspaceArrangeSemanticGroup[]
  semanticFlowItems: FlowItem[]
  effectiveGap: number
  spaceFit: WorkspaceArrangeSpaceFit
  /** The bucket windows snap to, or null when window sizes are preserved. */
  canonicalBucket: StandardWindowSizeBucket | null
  viewport?: Partial<Size>
  /** The content size a Space at its minimum size holds; a tight fit never shrinks below it. */
  contentMinSize: Size
}): Map<string, { x: number; y: number }> | null {
  const maxCanonicalColumns = (() => {
    if (!canonicalBucket) {
      return undefined
    }

    if (spaceFit !== 'keep') {
      return undefined
    }

    const cell = resolveCanonicalBucketCellSize(canonicalBucket)
    const strideWidth = Math.max(1, cell.width) + WORKSPACE_CANONICAL_GUTTER_PX
    // Capped like the root canvas: a Space however wide (stored state may be) never asks the
    // grid for more columns.
    return Math.min(
      MAX_GRID_COLUMNS,
      Math.max(1, Math.floor((innerRect.width + WORKSPACE_CANONICAL_GUTTER_PX) / strideWidth)),
    )
  })()
  const targetAspect =
    spaceFit === 'keep' && innerRect.width > 0 && innerRect.height > 0
      ? innerRect.width / innerRect.height
      : resolveViewportAspectRatio(viewport)

  const start = { x: innerRect.x, y: innerRect.y }

  if (spaceFit === 'keep') {
    if (
      semanticFlowItems.some(item => item.width > innerRect.width || item.height > innerRect.height)
    ) {
      return null
    }

    if (canonicalBucket) {
      const packed = resolveWorkspaceArrangeSemanticGridPlacements({
        groups: semanticGroups,
        start,
        cell: resolveCanonicalBucketCellSize(canonicalBucket),
        gap: WORKSPACE_CANONICAL_GUTTER_PX,
        targetAspect,
        maxColumns: maxCanonicalColumns,
        maxHeight: innerRect.height,
        compactAreaTolerance: SPACE_CANONICAL_PACKING_AREA_TOLERANCE,
      })

      return packed?.placements ?? null
    }

    return resolveBoundedFlowPacking({
      items: semanticFlowItems,
      bounds: innerRect,
      gap: effectiveGap,
    })
  }

  if (canonicalBucket) {
    const packed = resolveWorkspaceArrangeSemanticGridPlacements({
      groups: semanticGroups,
      start,
      cell: resolveCanonicalBucketCellSize(canonicalBucket),
      gap: WORKSPACE_CANONICAL_GUTTER_PX,
      targetAspect,
      maxColumns: maxCanonicalColumns,
      compactAreaTolerance: SPACE_CANONICAL_PACKING_AREA_TOLERANCE,
      minBounds: contentMinSize,
    })

    if (packed) {
      return packed.placements
    }
  }

  const maxItemWidth =
    semanticFlowItems.length > 0 ? Math.max(...semanticFlowItems.map(item => item.width)) : 0
  const wrapWidth = Math.max(
    innerRect.width,
    maxItemWidth,
    resolvePreferredFlowWrapWidth({
      items: semanticFlowItems,
      targetAspect,
    }),
  )

  return resolveFlowPacking({ items: semanticFlowItems, start, wrapWidth, gap: effectiveGap })
}

/** The grid's `arrange_too_large` refusal, restated for the Space being arranged. */
function namingSpaceWhenTooLarge<T>(
  space: WorkspaceArrangeSpace & { name?: unknown },
  pack: () => T,
): T {
  try {
    return pack()
  } catch (error) {
    const details =
      error instanceof OpenCoveAppError ? (error.details as Record<string, unknown>) : null
    if (details?.reason !== 'arrange_too_large') {
      throw error
    }
    const name = typeof space.name === 'string' && space.name ? space.name : space.id
    const cells = typeof details.cells === 'number' ? details.cells : Number.NaN
    throw arrangeTooLargeError(cells, { id: space.id, name })
  }
}

/**
 * Arranges one Space's own windows and child Spaces. The collapsed windows in `cardNodeIds` take
 * part as cards: the Space's own as one block (workspaceArrange.cardBlocks).
 */
export function arrangeWorkspaceInSpace<
  N extends WorkspaceArrangeNode,
  S extends WorkspaceArrangeSpace,
>(
  input: Parameters<typeof arrangeWorkspaceInSpaceLayout<N, S>>[0] & {
    cardNodeIds?: ReadonlySet<string>
  },
): WorkspaceArrangeResult<N, S> {
  const { cardNodeIds, ...layout } = input
  return arrangeWithCardBlocks(
    {
      nodes: layout.nodes,
      spaces: layout.spaces,
      cardNodeIds,
      scope: { kind: 'space', spaceId: layout.spaceId },
      alignCanonicalSizes: resolveArrangeStyle(layout.style).alignCanonicalSizes,
      standardWindowSizeBucket: layout.standardWindowSizeBucket,
    },
    (nodes, spaces) => arrangeWorkspaceInSpaceLayout({ ...layout, nodes, spaces }),
  )
}

/** The arrange of one Space, every window at the size its data gives. */
export function arrangeWorkspaceInSpaceLayout<
  N extends WorkspaceArrangeNode,
  S extends WorkspaceArrangeSpace,
>({
  spaceId,
  nodes,
  spaces,
  viewport,
  standardWindowSizeBucket,
  style,
  padding = WORKSPACE_ARRANGE_PADDING_PX,
  gap = WORKSPACE_ARRANGE_GAP_PX,
}: {
  spaceId: string
  nodes: N[]
  spaces: S[]
  viewport?: Partial<Size>
  standardWindowSizeBucket?: StandardWindowSizeBucket
  style?: WorkspaceArrangeStyle
  padding?: number
  gap?: number
}): WorkspaceArrangeResult<N, S> {
  const resolvedStyle = resolveArrangeStyle(style)
  const targetSpace = spaces.find(space => space.id === spaceId) ?? null
  if (!targetSpace) {
    return { nodes, spaces, warnings: [], didChange: false }
  }

  const nodeById = new Map(nodes.map(node => [node.id, node]))
  const ownedNodes = targetSpace.nodeIds
    .map(nodeId => nodeById.get(nodeId))
    .filter((node): node is N => Boolean(node))

  const tree = createArrangeSpaceTree(spaces)
  const childSpaces = (tree.childrenById.get(spaceId) ?? []).filter(child => Boolean(child.rect))
  if (ownedNodes.length === 0 && childSpaces.length === 0) {
    return { nodes, spaces, warnings: [], didChange: false }
  }

  const ownedNodeIdSet = new Set(ownedNodes.map(node => node.id))
  const canonicalBucket = resolvedStyle.alignCanonicalSizes
    ? (standardWindowSizeBucket ?? 'regular')
    : 'regular'
  const canonicalSizingNormalized = normalizeWorkspaceNodesToCanonicalSizing({
    nodes,
    enabled: resolvedStyle.alignCanonicalSizes,
    nodeIdSet: ownedNodeIdSet,
    bucket: canonicalBucket,
  })

  const normalizedNodes = canonicalSizingNormalized.nodes
  const normalizedNodeById = canonicalSizingNormalized.didChange
    ? new Map(normalizedNodes.map(node => [node.id, node]))
    : nodeById
  const normalizedOwnedNodes = targetSpace.nodeIds
    .map(nodeId => normalizedNodeById.get(nodeId))
    .filter((node): node is N => Boolean(node))

  const spaceMinSize = resolveArrangeSpaceMinSize(normalizedOwnedNodes, childSpaces.length)
  const resolvedSpaceRect =
    targetSpace.rect ??
    computeSpaceRectFromNodes(
      [
        ...normalizedOwnedNodes.map(node => ({
          x: node.position.x,
          y: node.position.y,
          width: node.data.width,
          height: node.data.height,
        })),
        ...childSpaces.map(child => child.rect!),
      ],
      spaceMinSize,
    )

  const innerRect: Rect = {
    x: resolvedSpaceRect.x + padding,
    y: resolvedSpaceRect.y + padding,
    width: resolvedSpaceRect.width - padding * 2,
    height: resolvedSpaceRect.height - padding * 2,
  }

  const effectiveGap = Math.round(gap / 2)
  const semanticGroups = createWorkspaceArrangeSemanticGroups({
    nodes: normalizedOwnedNodes,
    order: resolvedStyle.order,
  })
  const semanticGroupGap = resolvedStyle.alignCanonicalSizes
    ? WORKSPACE_CANONICAL_GUTTER_PX
    : effectiveGap
  const semanticFlowItems = createWorkspaceArrangeSemanticFlowItems({
    groups: semanticGroups,
    gap: semanticGroupGap,
  })
  const childBlocks = childSpaces
    .map(child => ({ id: child.id, rect: child.rect! }))
    .sort(stableRectSort)
    .map(child => ({ id: child.id, width: child.rect.width, height: child.rect.height }))
  // Child Spaces first, then the Space's own windows below them, as the canvas arrange does.
  const childPlacements =
    childBlocks.length === 0
      ? new Map<string, { x: number; y: number }>()
      : resolvedStyle.spaceFit === 'keep'
        ? resolveBoundedFlowPacking({ items: childBlocks, bounds: innerRect, gap: effectiveGap })
        : resolveFlowPacking({
            items: childBlocks,
            start: { x: innerRect.x, y: innerRect.y },
            wrapWidth: resolvePreferredFlowWrapWidth({
              items: [...childBlocks, ...semanticFlowItems],
              targetAspect: resolveViewportAspectRatio(viewport),
            }),
            gap: effectiveGap,
          })
  const childSectionHeight = childPlacements
    ? Math.max(
        0,
        ...childBlocks.map(
          block => (childPlacements.get(block.id)?.y ?? innerRect.y) + block.height - innerRect.y,
        ),
      )
    : 0
  const nodesRect: Rect =
    childBlocks.length === 0
      ? innerRect
      : {
          x: innerRect.x,
          y: innerRect.y + childSectionHeight + semanticGroupGap,
          width: innerRect.width,
          height: innerRect.height - childSectionHeight - semanticGroupGap,
        }
  const placements = !childPlacements
    ? null
    : normalizedOwnedNodes.length === 0
      ? new Map<string, { x: number; y: number }>()
      : namingSpaceWhenTooLarge(targetSpace, () =>
          resolveSpaceNodeGroupPlacements({
            innerRect: nodesRect,
            semanticGroups,
            semanticFlowItems,
            effectiveGap,
            spaceFit: resolvedStyle.spaceFit,
            canonicalBucket: resolvedStyle.alignCanonicalSizes ? canonicalBucket : null,
            viewport,
            contentMinSize: {
              width: Math.max(0, spaceMinSize.width - SPACE_NODE_PADDING * 2),
              height: Math.max(0, spaceMinSize.height - SPACE_NODE_PADDING * 2),
            },
          }),
        )

  if (!placements) {
    return {
      nodes,
      spaces,
      warnings: [{ kind: 'space_no_room', spaceId }],
      didChange: false,
    }
  }

  let didChange = false
  const nodePlacements = resolveWorkspaceArrangeSemanticNodePlacements({
    groups: semanticGroups,
    groupPlacements: placements,
    gap: semanticGroupGap,
  })
  const nextNodes = normalizedNodes.map(node => {
    const placement = nodePlacements.get(node.id)
    if (!placement) {
      return node
    }

    if (node.position.x === placement.x && node.position.y === placement.y) {
      return node
    }

    didChange = true
    return {
      ...node,
      position: {
        x: placement.x,
        y: placement.y,
      },
    }
  })

  const childDeltaById = new Map<string, ArrangeDelta>()
  for (const child of childSpaces) {
    const placed = childPlacements?.get(child.id)
    if (placed) {
      childDeltaById.set(child.id, { dx: placed.x - child.rect!.x, dy: placed.y - child.rect!.y })
    }
  }
  const translated = translateArrangeSubtrees({
    nodes: nextNodes,
    spaces,
    tree,
    deltaBySpaceId: childDeltaById,
    skipNodeIds: ownedNodeIdSet,
  })
  if (translated.didChange) {
    didChange = true
  }

  const nextSpaceRect = (() => {
    if (resolvedStyle.spaceFit === 'keep') {
      return resolvedSpaceRect
    }

    const placedById = new Map(translated.nodes.map(node => [node.id, node]))
    const placedOwnedNodes = targetSpace.nodeIds
      .map(nodeId => placedById.get(nodeId))
      .filter((node): node is N => Boolean(node))
    const childIdSet = new Set(childSpaces.map(child => child.id))

    return computeSpaceRectFromNodes(
      [
        ...placedOwnedNodes.map(node => ({
          x: node.position.x,
          y: node.position.y,
          width: node.data.width,
          height: node.data.height,
        })),
        ...translated.spaces.flatMap(space =>
          childIdSet.has(space.id) && space.rect ? [space.rect] : [],
        ),
      ],
      spaceMinSize,
    )
  })()

  const fittedSpaces =
    targetSpace.rect &&
    nextSpaceRect.x === targetSpace.rect.x &&
    nextSpaceRect.y === targetSpace.rect.y &&
    nextSpaceRect.width === targetSpace.rect.width &&
    nextSpaceRect.height === targetSpace.rect.height
      ? translated.spaces
      : translated.spaces.map(space =>
          space.id === spaceId
            ? {
                ...space,
                rect: nextSpaceRect,
              }
            : space,
        )
  // A child Space that grew is held again by every ancestor; nothing is left outside its parent.
  const nextSpaces = growArrangeAncestors({ spaces: fittedSpaces, tree, spaceId, padding })

  if (nextSpaces !== spaces) {
    didChange = true
  }

  return didChange || canonicalSizingNormalized.didChange
    ? { nodes: translated.nodes, spaces: nextSpaces, warnings: [], didChange: true }
    : { nodes, spaces, warnings: [], didChange: false }
}
