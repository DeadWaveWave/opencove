import type { SelectionDraftState } from '../components/workspaceCanvas/types'
import type { WorkspaceSpaceRect } from '../types'
import { areLiveNodesEqual, type LiveNodes } from '../utils/canvasLiveNodes'
import { areWorkspaceSnapGuidesEqual, type WorkspaceSnapGuide } from '../utils/workspaceSnap'
import type { CanvasSliceWrite } from './canvasStore'

type FramePreview = ReadonlyMap<string, WorkspaceSpaceRect>

type Point = { readonly x: number; readonly y: number }

/**
 * What the pieces of a node drag share: the owner of the drag start writes the anchors, the change
 * path writes the dragging flag and the exclusive anchor, the session writes the baselines. UI
 * projection only; it resets with the workspace's store.
 */
export interface CanvasNodeDragState {
  /** The window the pointer grabbed, and where on it. */
  readonly pointerAnchor: { readonly nodeId: string; readonly offset: Point } | null
  /** The window whose selection the drag start replaced: only its position changes count. */
  readonly exclusiveAnchorNodeId: string | null
  /** Whether a drag frame has run since the last release. */
  readonly isDragging: boolean
  /** The positions of every window when the gesture began. */
  readonly baselinePositions: Map<string, { x: number; y: number }> | null
  /** The rects of every Space when the gesture began. */
  readonly baselineSpaceRects: Map<string, WorkspaceSpaceRect> | null
}

export interface CanvasNodeDragBaseline {
  readonly positions: Map<string, { x: number; y: number }>
  readonly spaceRects: Map<string, WorkspaceSpaceRect>
}

/**
 * What a gesture shows while it runs: UI projection only, never persisted, never synced. A node
 * drag and a Space drag both publish here; the document changes once, at the release.
 */
export interface CanvasInteractionState {
  /**
   * The overlay of a node or Space gesture: an entry for each window the gesture owns, as of the
   * last drag frame, and none for the others. Null while no gesture is live. `applyLiveNodes`
   * turns it and the committed nodes into what React Flow shows.
   */
  readonly liveNodes: LiveNodes | null
  /** The snap guides of a node or Space drag; null while none is shown. */
  readonly snapGuides: WorkspaceSnapGuide[] | null
  /** The Space frames a node drag would produce (a Space-dominant or edge-crossing drop). */
  readonly nodeDragFramePreview: FramePreview | null
  /** The Space frames of a Space drag (move or resize), from the pointer down to the release. */
  readonly spaceDragFramePreview: FramePreview | null
  /**
   * The marquee session, from the pointer down to the end of its two settling frames; null while
   * none runs. Immutable: the one owner (`useSelectionDraft`) replaces it through the commands.
   * The overlay draws it while `phase` is `active`.
   */
  readonly selectionDraft: Readonly<SelectionDraftState> | null
  /** The node drag gesture's shared facts. */
  readonly nodeDrag: CanvasNodeDragState
  /** A session preference, not per-frame state; the provider carries it across a workspace switch. */
  readonly magneticSnappingEnabled: boolean
}

export interface CanvasInteractionCommands {
  /** Replaces the overlay (an equal map keeps the stored one and notifies nobody); each frame of a node drag calls it. */
  publishLiveNodes(liveNodes: LiveNodes): void
  /** A no-op, and notifies nobody, when no gesture is live. A node release and a Space release both end it. */
  endLiveNodes(): void
  /** Equal guides (`areWorkspaceSnapGuidesEqual`) keep the stored ones and notify nobody. */
  setSnapGuides(guides: WorkspaceSnapGuide[] | null): void
  /** An equal preview (the same ids, the same rects) keeps the stored one and notifies nobody. */
  setNodeDragFramePreview(preview: FramePreview | null): void
  /** An equal preview (the same ids, the same rects) keeps the stored one and notifies nobody. */
  setSpaceDragFramePreview(preview: FramePreview | null): void
  /** Replaces the session. */
  startSelectionDraft(draft: SelectionDraftState): void
  /** Moves the pointer of an active session; an equal pointer, or no active session, is a no-op. */
  updateSelectionDraft(pointer: { currentX: number; currentY: number }): void
  /** Active to settling, at the last pointer if one is given; a no-op otherwise. */
  settleSelectionDraft(pointer?: { currentX: number; currentY: number }): void
  /** Ends the session; with one given, only while it is still the stored one. */
  endSelectionDraft(session?: Readonly<SelectionDraftState>): void
  /** An equal anchor keeps the stored one and notifies nobody. */
  setNodeDragAnchor(anchor: { nodeId: string; offset: Point } | null): void
  setExclusiveNodeDragAnchor(nodeId: string | null): void
  /** The change path calls it once per batch; an equal value notifies nobody. */
  setNodeDragging(isDragging: boolean): void
  setNodeDragBaseline(baseline: CanvasNodeDragBaseline | null): void
  /** Clears every field of the gesture in one update; a no-op when nothing is set. */
  endNodeDragGesture(): void
  toggleMagneticSnapping(): void
}

export interface CanvasInteractionInitialState {
  readonly magneticSnappingEnabled?: boolean
}

export function createInitialCanvasInteractionState(
  initial: CanvasInteractionInitialState = {},
): CanvasInteractionState {
  return {
    liveNodes: null,
    snapGuides: null,
    nodeDragFramePreview: null,
    spaceDragFramePreview: null,
    selectionDraft: null,
    nodeDrag: NO_NODE_DRAG,
    magneticSnappingEnabled: initial.magneticSnappingEnabled ?? true,
  }
}

const NO_NODE_DRAG: CanvasNodeDragState = Object.freeze({
  pointerAnchor: null,
  exclusiveAnchorNodeId: null,
  isDragging: false,
  baselinePositions: null,
  baselineSpaceRects: null,
})

function areSpaceRectsEqual(a: WorkspaceSpaceRect, b: WorkspaceSpaceRect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

function areFramePreviewsEqual(a: FramePreview | null, b: FramePreview | null): boolean {
  if (a === b) {
    return true
  }

  if (!a || !b || a.size !== b.size) {
    return false
  }

  for (const [spaceId, rect] of a.entries()) {
    const other = b.get(spaceId)
    if (!other || !areSpaceRectsEqual(rect, other)) {
      return false
    }
  }

  return true
}

export function createCanvasInteractionCommands(
  write: CanvasSliceWrite<CanvasInteractionState>,
): CanvasInteractionCommands {
  return {
    publishLiveNodes: liveNodes =>
      write(interaction =>
        areLiveNodesEqual(interaction.liveNodes, liveNodes)
          ? interaction
          : { ...interaction, liveNodes },
      ),
    endLiveNodes: () =>
      write(interaction =>
        interaction.liveNodes === null ? interaction : { ...interaction, liveNodes: null },
      ),
    setSnapGuides: guides =>
      write(interaction =>
        areWorkspaceSnapGuidesEqual(interaction.snapGuides, guides)
          ? interaction
          : { ...interaction, snapGuides: guides },
      ),
    setNodeDragFramePreview: preview =>
      write(interaction =>
        areFramePreviewsEqual(interaction.nodeDragFramePreview, preview)
          ? interaction
          : { ...interaction, nodeDragFramePreview: preview },
      ),
    setSpaceDragFramePreview: preview =>
      write(interaction =>
        areFramePreviewsEqual(interaction.spaceDragFramePreview, preview)
          ? interaction
          : { ...interaction, spaceDragFramePreview: preview },
      ),
    startSelectionDraft: draft =>
      write(interaction => ({ ...interaction, selectionDraft: { ...draft } })),
    updateSelectionDraft: pointer =>
      write(interaction => {
        const draft = interaction.selectionDraft
        if (
          draft === null ||
          draft.phase !== 'active' ||
          (draft.currentX === pointer.currentX && draft.currentY === pointer.currentY)
        ) {
          return interaction
        }
        return {
          ...interaction,
          selectionDraft: { ...draft, currentX: pointer.currentX, currentY: pointer.currentY },
        }
      }),
    settleSelectionDraft: pointer =>
      write(interaction => {
        const draft = interaction.selectionDraft
        if (draft === null || draft.phase !== 'active') {
          return interaction
        }
        return {
          ...interaction,
          selectionDraft: {
            ...draft,
            currentX: pointer?.currentX ?? draft.currentX,
            currentY: pointer?.currentY ?? draft.currentY,
            phase: 'settling',
          },
        }
      }),
    endSelectionDraft: session =>
      write(interaction =>
        interaction.selectionDraft === null ||
        (session !== undefined && interaction.selectionDraft !== session)
          ? interaction
          : { ...interaction, selectionDraft: null },
      ),
    setNodeDragAnchor: anchor =>
      write(interaction => {
        const current = interaction.nodeDrag.pointerAnchor
        if (
          current === anchor ||
          (current !== null &&
            anchor !== null &&
            current.nodeId === anchor.nodeId &&
            current.offset.x === anchor.offset.x &&
            current.offset.y === anchor.offset.y)
        ) {
          return interaction
        }
        return {
          ...interaction,
          nodeDrag: { ...interaction.nodeDrag, pointerAnchor: anchor },
        }
      }),
    setExclusiveNodeDragAnchor: nodeId =>
      write(interaction =>
        interaction.nodeDrag.exclusiveAnchorNodeId === nodeId
          ? interaction
          : {
              ...interaction,
              nodeDrag: { ...interaction.nodeDrag, exclusiveAnchorNodeId: nodeId },
            },
      ),
    setNodeDragging: isDragging =>
      write(interaction =>
        interaction.nodeDrag.isDragging === isDragging
          ? interaction
          : { ...interaction, nodeDrag: { ...interaction.nodeDrag, isDragging } },
      ),
    setNodeDragBaseline: baseline =>
      write(interaction => {
        const positions = baseline?.positions ?? null
        const spaceRects = baseline?.spaceRects ?? null
        const { nodeDrag } = interaction
        return nodeDrag.baselinePositions === positions &&
          nodeDrag.baselineSpaceRects === spaceRects
          ? interaction
          : {
              ...interaction,
              nodeDrag: {
                ...nodeDrag,
                baselinePositions: positions,
                baselineSpaceRects: spaceRects,
              },
            }
      }),
    endNodeDragGesture: () =>
      write(interaction =>
        interaction.nodeDrag === NO_NODE_DRAG ||
        (interaction.nodeDrag.pointerAnchor === null &&
          interaction.nodeDrag.exclusiveAnchorNodeId === null &&
          !interaction.nodeDrag.isDragging &&
          interaction.nodeDrag.baselinePositions === null &&
          interaction.nodeDrag.baselineSpaceRects === null)
          ? interaction
          : { ...interaction, nodeDrag: NO_NODE_DRAG },
      ),
    toggleMagneticSnapping: () =>
      write(interaction => ({
        ...interaction,
        magneticSnappingEnabled: !interaction.magneticSnappingEnabled,
      })),
  }
}
