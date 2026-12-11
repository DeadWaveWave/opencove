// The arrange algorithm is a domain function shared with the Worker's `canvas.arrange`; the
// renderer's React Flow nodes and Spaces satisfy its structural input types.
export {
  WORKSPACE_ARRANGE_GAP_PX,
  WORKSPACE_ARRANGE_GRID_PX,
  WORKSPACE_ARRANGE_PADDING_PX,
  type WorkspaceArrangeResult,
  type WorkspaceArrangeSpaceFit,
  type WorkspaceArrangeStyle,
  type WorkspaceArrangeWarning,
} from '@contexts/workspace/domain/workspaceArrange/workspaceArrange.shared'

export { arrangeWorkspaceAll } from '@contexts/workspace/domain/workspaceArrange/workspaceArrange.all'
export { arrangeWorkspaceCanvas } from '@contexts/workspace/domain/workspaceArrange/workspaceArrange.canvas'
export { arrangeWorkspaceInSpace } from '@contexts/workspace/domain/workspaceArrange/workspaceArrange.inSpace'

export type { WorkspaceArrangeOrder } from '@contexts/workspace/domain/workspaceArrange/workspaceArrange.ordering'
