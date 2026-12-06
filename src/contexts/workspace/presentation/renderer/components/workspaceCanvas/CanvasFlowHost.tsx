import { useMemo, type ComponentProps } from 'react'
import type { CanvasInteractionState } from '../../store/canvasStore.interaction'
import { selectDragSurfaceMode, selectNodeIds } from '../../store/canvasStore.selection'
import type { WorkspaceDocument } from '../../store/workspaceDocument'
import {
  useCanvasDocument,
  useCanvasInteraction,
  useCanvasSelection,
} from '../../store/canvasStoreContext'
import { applyLiveNodes, decorateFlowNodes } from '../../utils/canvasLiveNodes'
import { useCanvasCommitProbe } from '../shared/windowCommitProbe'
import { TerminalDisplayAlignedWorkspaceCanvasView } from './TerminalDisplayAlignedWorkspaceCanvasView'
import { useWorkspaceCanvasTaskAgentEdges } from './hooks/useTaskAgentEdges'
import { resolveSpaceVisuals } from './spaceVisuals'

type AlignedViewProps = ComponentProps<typeof TerminalDisplayAlignedWorkspaceCanvasView>

const selectLiveNodes = (interaction: CanvasInteractionState) => interaction.liveNodes
// One subscription for both previews: a Space drag's frame, or without one a node drag's. The two
// are never live together, and the selector returns a stored value, so it passes the contract of
// `useCanvasInteraction`.
const selectFramePreview = (interaction: CanvasInteractionState) =>
  interaction.spaceDragFramePreview ?? interaction.nodeDragFramePreview
const selectNodes = (document: WorkspaceDocument) => document.nodes
const selectSpaces = (document: WorkspaceDocument) => document.spaces

/**
 * The subscriber of the document, the selection and the live node frames (Decision 2 of #738 and of
 * S9, #647): a document write, a selection change, a node drag frame or a Space drag frame renders
 * this host and the canvas view below it, and `WorkspaceCanvasInner` does not. What React Flow gets
 * is the committed nodes with the selection applied (`decorateFlowNodes`) and the live overlay
 * applied over them (`applyLiveNodes`).
 */
export function CanvasFlowHost(
  viewProps: Omit<
    AlignedViewProps,
    'nodes' | 'spaces' | 'edges' | 'spaceVisuals' | 'spaceFramePreview' | 'selectedNodeCount'
  >,
) {
  const documentNodes = useCanvasDocument(selectNodes)
  const spaces = useCanvasDocument(selectSpaces)
  const selectedNodeIds = useCanvasSelection(selectNodeIds)
  const isDragSurfaceSelectionMode = useCanvasSelection(selectDragSurfaceMode)
  const liveNodes = useCanvasInteraction(selectLiveNodes)
  const spaceFramePreview = useCanvasInteraction(selectFramePreview)
  // `props` changes when Inner renders this host; any other key names the store value that did.
  useCanvasCommitProbe('CanvasFlowHost', {
    props: viewProps,
    documentNodes,
    spaces,
    selectedNodeIds,
    isDragSurfaceSelectionMode,
    liveNodes,
    spaceFramePreview,
  })

  // The committed view: the document's nodes with the selection applied. A gesture's live positions
  // are not part of it (`applyLiveNodes` below).
  const committedNodes = useMemo(
    () => decorateFlowNodes(documentNodes, new Set(selectedNodeIds), isDragSurfaceSelectionMode),
    [documentNodes, isDragSurfaceSelectionMode, selectedNodeIds],
  )
  const nodes = useMemo(
    () => applyLiveNodes(committedNodes, liveNodes),
    [committedNodes, liveNodes],
  )
  const edges = useWorkspaceCanvasTaskAgentEdges(committedNodes)
  const spaceVisuals = useMemo(() => resolveSpaceVisuals(spaces), [spaces])

  return (
    <TerminalDisplayAlignedWorkspaceCanvasView
      {...viewProps}
      nodes={nodes}
      spaces={spaces}
      edges={edges}
      spaceVisuals={spaceVisuals}
      spaceFramePreview={spaceFramePreview}
      selectedNodeCount={selectedNodeIds.length}
    />
  )
}
