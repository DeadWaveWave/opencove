import type { RuntimeStatusNodeData } from '../workspaceNodeRuntimeStatus'
import type { Rect } from './workspaceArrange.flowPacking'
import type { WorkspaceArrangeOrder } from './workspaceArrange.ordering'

export const WORKSPACE_ARRANGE_PADDING_PX = 24
export const WORKSPACE_ARRANGE_GAP_PX = 24
export const WORKSPACE_ARRANGE_GRID_PX = 24

/**
 * The fields of a window the arrange algorithm reads. The renderer's React Flow node and the
 * Worker's durable record both satisfy it, so both run the same layout.
 */
export interface WorkspaceArrangeNodeData extends RuntimeStatusNodeData {
  width: number
  height: number
  /**
   * `card`: arranged at its own size, never snapped to a canonical size. Only the card blocks the
   * arrange builds for collapsed windows carry it; a collapsed window itself keeps its window size
   * in `width`/`height` and is named by the caller's `cardNodeIds` (workspaceArrange.cardBlocks).
   */
  presentation?: 'window' | 'card'
  startedAt?: string | null
  /**
   * Read only on a collapsed card, for its place in its block: the runtime status (the durable
   * `status`, or the live run state of an Agent running in it, `resolveLiveRuntimeStatus`) and exit.
   */
  exitCode?: number | null
  /** Read only on a task window: its creation time, status and the Agent it is paired with. */
  task?: {
    createdAt?: string | null
    status?: string | null
    linkedAgentNodeId?: string | null
  } | null
  /** Read only on an image window: the natural size its canonical size keeps the aspect of. */
  image?: { naturalWidth?: number | null; naturalHeight?: number | null } | null
}

export interface WorkspaceArrangeNode {
  id: string
  position: { x: number; y: number }
  data: WorkspaceArrangeNodeData
}

export interface WorkspaceArrangeSpace {
  id: string
  /** The Space's direct members; a child Space lists its own. */
  nodeIds: string[]
  rect: Rect | null
  /** The Space this one is nested in; arrange moves a child Space as one rigid block. */
  parentSpaceId?: string | null
}

export type WorkspaceArrangeSpaceFit = 'tight' | 'keep'

export interface WorkspaceArrangeStyle {
  order?: WorkspaceArrangeOrder
  spaceFit?: WorkspaceArrangeSpaceFit
  alignCanonicalSizes?: boolean
}

export type WorkspaceArrangeWarning =
  | { kind: 'space_missing_rect'; spaceId: string }
  | { kind: 'space_no_room'; spaceId: string }

export interface WorkspaceArrangeResult<
  N extends WorkspaceArrangeNode = WorkspaceArrangeNode,
  S extends WorkspaceArrangeSpace = WorkspaceArrangeSpace,
> {
  nodes: N[]
  spaces: S[]
  warnings: WorkspaceArrangeWarning[]
  didChange: boolean
}

export function computeOwnedNodeIdSet(spaces: WorkspaceArrangeSpace[]): Set<string> {
  const owned = new Set<string>()
  for (const space of spaces) {
    for (const nodeId of space.nodeIds) {
      owned.add(nodeId)
    }
  }
  return owned
}

export function resolveArrangeStyle(
  style?: WorkspaceArrangeStyle,
): Required<WorkspaceArrangeStyle> {
  return {
    order: style?.order ?? 'position',
    spaceFit: style?.spaceFit ?? 'tight',
    alignCanonicalSizes: style?.alignCanonicalSizes ?? true,
  }
}
