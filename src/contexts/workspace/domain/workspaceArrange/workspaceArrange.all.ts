import type { StandardWindowSizeBucket } from '../../../settings/domain/agentSettings'
import type { Size } from '../workspaceNodeSizing'
import { arrangeWorkspaceCanvas } from './workspaceArrange.canvas'
import { arrangeWorkspaceInSpace } from './workspaceArrange.inSpace'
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
} from './workspaceArrange.shared'

export function arrangeWorkspaceAll<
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
    const innerResult = arrangeWorkspaceInSpace({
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

  const outer = arrangeWorkspaceCanvas({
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
