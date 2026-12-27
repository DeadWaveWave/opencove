import type { StandardWindowSizeBucket } from '../../../settings/domain/agentSettings'
import type { Size } from '../workspaceNodeSizing'
import { arrangeWorkspaceCanvasLayout } from './workspaceArrange.canvas'
import { arrangeWithCardBlocks } from './workspaceArrange.cardBlocks'
import { arrangeWorkspaceInSpaceLayout } from './workspaceArrange.inSpace'
import { createArrangeSpaceTree } from './workspaceArrange.nesting'
import {
  WORKSPACE_ARRANGE_GAP_PX,
  WORKSPACE_ARRANGE_GRID_PX,
  WORKSPACE_ARRANGE_PADDING_PX,
  type WorkspaceArrangeNode,
  type WorkspaceArrangeResult,
  type WorkspaceArrangeSpace,
  type WorkspaceArrangeStyle,
  type WorkspaceArrangeWarning,
  resolveArrangeStyle,
} from './workspaceArrange.shared'

/**
 * Arranges every Space, deepest first, then the root canvas. The collapsed windows in `cardNodeIds`
 * take part as cards: each container's own as one block (workspaceArrange.cardBlocks).
 */
export function arrangeWorkspaceAll<
  N extends WorkspaceArrangeNode,
  S extends WorkspaceArrangeSpace,
>(
  input: Parameters<typeof arrangeWorkspaceAllLayout<N, S>>[0] & {
    cardNodeIds?: ReadonlySet<string>
  },
): WorkspaceArrangeResult<N, S> {
  const { cardNodeIds, ...layout } = input
  return arrangeWithCardBlocks(
    {
      nodes: layout.nodes,
      spaces: layout.spaces,
      cardNodeIds,
      scope: { kind: 'all' },
      alignCanonicalSizes: resolveArrangeStyle(layout.style).alignCanonicalSizes,
      standardWindowSizeBucket: layout.standardWindowSizeBucket,
    },
    (nodes, spaces) => arrangeWorkspaceAllLayout({ ...layout, nodes, spaces }),
  )
}

function arrangeWorkspaceAllLayout<
  N extends WorkspaceArrangeNode,
  S extends WorkspaceArrangeSpace,
>({
  nodes,
  spaces,
  wrapWidth,
  viewport,
  standardWindowSizeBucket,
  style,
  padding = WORKSPACE_ARRANGE_PADDING_PX,
  gap = WORKSPACE_ARRANGE_GAP_PX,
  grid = WORKSPACE_ARRANGE_GRID_PX,
}: {
  nodes: N[]
  spaces: S[]
  wrapWidth: number
  viewport?: Partial<Size>
  standardWindowSizeBucket?: StandardWindowSizeBucket
  style?: WorkspaceArrangeStyle
  padding?: number
  gap?: number
  grid?: number
}): WorkspaceArrangeResult<N, S> {
  let nextNodes = nodes
  let nextSpaces = spaces
  let didInnerChange = false
  const warnings: WorkspaceArrangeWarning[] = []

  // Children before parents (deepest first), so a parent packs child blocks at their final size.
  const tree = createArrangeSpaceTree(spaces)
  const depthOf = (space: S): number => tree.depthById.get(space.id) ?? 0
  const innerOrder = tree.hasNesting
    ? [...spaces].sort((left, right) => depthOf(right) - depthOf(left))
    : spaces

  for (const space of innerOrder) {
    const innerResult = arrangeWorkspaceInSpaceLayout({
      spaceId: space.id,
      nodes: nextNodes,
      spaces: nextSpaces,
      viewport,
      standardWindowSizeBucket,
      style,
      padding,
      gap,
    })

    if (innerResult.warnings.length > 0) {
      warnings.push(...innerResult.warnings)
      continue
    }

    if (innerResult.didChange) {
      didInnerChange = true
      nextNodes = innerResult.nodes
      nextSpaces = innerResult.spaces
    }
  }

  const outer = arrangeWorkspaceCanvasLayout({
    nodes: nextNodes,
    spaces: nextSpaces,
    wrapWidth,
    viewport,
    standardWindowSizeBucket,
    style,
    gap,
    grid,
  })

  return {
    nodes: outer.nodes,
    spaces: outer.spaces,
    warnings,
    didChange: didInnerChange || outer.didChange,
  }
}
