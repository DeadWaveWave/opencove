import type { ComponentProps } from 'react'
import type { useWorkspaceStateHandlers } from '@app/renderer/shell/hooks/useWorkspaceStateHandlers'
import { describe, expect, expectTypeOf, it } from 'vitest'
import type { WorkspaceCanvasProps } from '../types'
import type { CanvasFlowHost } from '../CanvasFlowHost'
import type { WorkspaceCanvasViewProps } from '../WorkspaceCanvasView.types'
import type { useWorkspaceCanvasState } from './useCanvasState'
import type { useWorkspaceCanvasSpaceDrag } from './useSpaceDrag'
import type { useIgnoredPaneClick } from './useIgnoredPaneClick'
import type { WorkspaceCanvasNodeDragSession } from './useNodeDragSession.types'
import type * as workspaceCanvasHooks from './index'
import type { useWorkspaceCanvasLabelColorFilter } from './useLabelColorFilter'
import type {
  UseWorkspaceCanvasNodesStoreParams,
  UseWorkspaceCanvasNodesStoreResult,
} from './useNodesStore.types'

// The end of #702 (S5 of #647): the canvas state no longer exposes the Spaces ref, and neither the
// node store nor the canvas takes the persistence flush as a callback. `pnpm check` compiles this
// file, so each directive below fails the check (unused directive) the day its field comes back.
// The reads are expressions of the field, not aliases of its type: an unused alias would raise an
// error of its own on the same line and keep the directive satisfied.
describe('the retired canvas channels', () => {
  it('are not part of the canvas state', () => {
    const canvasState = {} as ReturnType<typeof useWorkspaceCanvasState>

    // @ts-expect-error -- spacesRef is retired; read Spaces with useReadCanvasDocument (#647 S5)
    expect(canvasState.spacesRef).toBeUndefined()
  })

  it('are not part of the node store parameters', () => {
    const params = {} as UseWorkspaceCanvasNodesStoreParams

    // @ts-expect-error -- onRequestPersistFlush is retired; flush on the write with { flush: true } (#647 S5)
    expect(params.onRequestPersistFlush).toBeUndefined()
  })

  it('are not part of the canvas props', () => {
    const props = {} as WorkspaceCanvasProps

    // @ts-expect-error -- onRequestPersistFlush is retired; the canvas flushes through the document commands (#647 S5)
    expect(props.onRequestPersistFlush).toBeUndefined()
  })

  // #738 (S6 of #647), the `interaction` slice: the marquee rectangle and the snapping toggle live
  // in the canvas store, not in the canvas state, and the view props no longer carry them.
  it('do not keep the marquee rectangle or the snapping toggle in the canvas state', () => {
    const canvasState = {} as ReturnType<typeof useWorkspaceCanvasState>

    // @ts-expect-error -- selectionDraftUi is retired; subscribe with useCanvasInteraction (#738)
    expect(canvasState.selectionDraftUi).toBeUndefined()
    // @ts-expect-error -- setSelectionDraftUi is retired; write with setSelectionDraft (#738)
    expect(canvasState.setSelectionDraftUi).toBeUndefined()
    // @ts-expect-error -- magneticSnappingEnabledRef is retired; read useReadCanvasInteraction (#738)
    expect(canvasState.magneticSnappingEnabledRef).toBeUndefined()
    // @ts-expect-error -- magneticSnappingEnabled is retired; subscribe with useCanvasInteraction (#738)
    expect(canvasState.magneticSnappingEnabled).toBeUndefined()
    // @ts-expect-error -- setMagneticSnappingEnabled is retired; use toggleMagneticSnapping (#738)
    expect(canvasState.setMagneticSnappingEnabled).toBeUndefined()
  })

  // #738 (S6 of #647), the node drag overlay: the canvas state keeps no copy of the nodes of a
  // gesture and no guides. The live nodes and the guides live in the canvas store, and the flow
  // host and the guides overlay subscribe to them.
  it('do not keep a copy of the canvas nodes, the transient flag or the snap guides in the canvas state', () => {
    const canvasState = {} as ReturnType<typeof useWorkspaceCanvasState>

    // @ts-expect-error -- setCanvasNodes is retired; a drag frame writes publishLiveNodes (#738)
    expect(canvasState.setCanvasNodes).toBeUndefined()
    // @ts-expect-error -- snapGuides is retired; the guides overlay subscribes with useCanvasInteraction (#738)
    expect(canvasState.snapGuides).toBeUndefined()
    // @ts-expect-error -- setSnapGuides is retired; write with the setSnapGuides command (#738)
    expect(canvasState.setSnapGuides).toBeUndefined()
    // @ts-expect-error -- hasTransientNodePositionsRef is retired; read liveNodes from the store (#738)
    expect(canvasState.hasTransientNodePositionsRef).toBeUndefined()
  })

  // #647 S8 (PR 1): the camera lives in React Flow's store. The gestures read it when an event
  // arrives, so the canvas state holds no copy of it.
  it('do not keep a copy of the camera in the canvas state', () => {
    const canvasState = {} as ReturnType<typeof useWorkspaceCanvasState>

    // @ts-expect-error -- viewportRef is retired; read flowStore.getState().transform (#647 S8)
    expect(canvasState.viewportRef).toBeUndefined()
  })

  // #647 S8 (PR 2): the canvas commits its own camera through the commit point, bound to its
  // workspace. Neither the shell nor a prop chain hands it a callback, and the view's own move
  // handler no longer reports a camera.
  it('do not hand the canvas a viewport callback, in props, view props or shell handlers', () => {
    const props = {} as WorkspaceCanvasProps
    const viewProps = {} as WorkspaceCanvasViewProps
    const handlers = {} as ReturnType<typeof useWorkspaceStateHandlers>

    // @ts-expect-error -- onViewportChange is retired; useCanvasViewportCommit commits the camera (#647 S8)
    expect(props.onViewportChange).toBeUndefined()
    // @ts-expect-error -- onMoveEnd is retired; the view keeps its own handler for DPR snapping (#647 S8)
    expect(viewProps.onMoveEnd).toBeUndefined()
    // @ts-expect-error -- handleWorkspaceViewportChange is retired; it wrote the active workspace (#647 S8)
    expect(handlers.handleWorkspaceViewportChange).toBeUndefined()
  })

  // #647 S8 (PR 3): the canvas places each workspace's camera once, in an effect keyed on the
  // workspace's document reader, so no ref records which workspace it showed. The camera also
  // reaches React Flow's `defaultViewport` from the document, not from a prop, so a commit does
  // not render the canvas.
  it('do not record the shown workspace in a ref, and take no viewport prop', () => {
    const canvasState = {} as ReturnType<typeof useWorkspaceCanvasState>
    const props = {} as WorkspaceCanvasProps
    const viewProps = {} as WorkspaceCanvasViewProps

    // @ts-expect-error -- restoredViewportWorkspaceIdRef is retired; the entry effect is keyed on the document reader (#647 S8)
    expect(canvasState.restoredViewportWorkspaceIdRef).toBeUndefined()
    // @ts-expect-error -- viewport is retired; the entry and defaultViewport read the document (#647 S8)
    expect(props.viewport).toBeUndefined()
    // @ts-expect-error -- viewport is retired; the view reads defaultViewport from the document once (#647 S8)
    expect(viewProps.viewport).toBeUndefined()
  })

  // #647 S8 (PR 4): the wheel and gesture input state has one owner, `useTrackpadGestures`, which
  // writes it and returns the detected mode and the capture flag. The canvas state holds none of
  // its six fields, so no other hook can be handed a channel into it.
  it('do not keep the wheel and gesture input state in the canvas state', () => {
    const canvasState = {} as ReturnType<typeof useWorkspaceCanvasState>

    // @ts-expect-error -- trackpadGestureLockRef is retired; useTrackpadGestures owns the lock (#647 S8)
    expect(canvasState.trackpadGestureLockRef).toBeUndefined()
    // @ts-expect-error -- inputModalityStateRef is retired; useTrackpadGestures owns the detector (#647 S8)
    expect(canvasState.inputModalityStateRef).toBeUndefined()
    // @ts-expect-error -- detectedCanvasInputMode is retired; useTrackpadGestures returns it (#647 S8)
    expect(canvasState.detectedCanvasInputMode).toBeUndefined()
    // @ts-expect-error -- setDetectedCanvasInputMode is retired; only useTrackpadGestures sets it (#647 S8)
    expect(canvasState.setDetectedCanvasInputMode).toBeUndefined()
    // @ts-expect-error -- isCanvasWheelGestureCaptureActive is retired; useTrackpadGestures returns it (#647 S8)
    expect(canvasState.isCanvasWheelGestureCaptureActive).toBeUndefined()
    // @ts-expect-error -- setIsCanvasWheelGestureCaptureActive is retired; only useTrackpadGestures sets it (#647 S8)
    expect(canvasState.setIsCanvasWheelGestureCaptureActive).toBeUndefined()
  })

  // #738 (S6 of #647), the commit path: the node store keeps no mirror of the canvas view. The
  // change path and the writers read the document and the canvas store when they run.
  it('do not keep the canvas view in the node store', () => {
    const store = {} as UseWorkspaceCanvasNodesStoreResult

    // @ts-expect-error -- nodesRef is retired; read useReadCanvasDocument, write useCanvasNodeWriter (#738)
    expect(store.nodesRef).toBeUndefined()
  })

  it('do not hand the node store a gesture callback or a commit callback', () => {
    const params = {} as UseWorkspaceCanvasNodesStoreParams

    // @ts-expect-error -- onNodesCommitted is retired; a canvas write no longer ends the overlay (#738)
    expect(params.onNodesCommitted).toBeUndefined()
    // @ts-expect-error -- isLiveGestureActive is retired; a canvas write never reads live positions (#738)
    expect(params.isLiveGestureActive).toBeUndefined()
  })

  it('are not part of the canvas view props', () => {
    const props = {} as WorkspaceCanvasViewProps

    // @ts-expect-error -- snapGuides is retired; the guides overlay subscribes itself (#738)
    expect(props.snapGuides).toBeUndefined()
    // @ts-expect-error -- selectionDraft is retired; the draft overlay subscribes itself (#738)
    expect(props.selectionDraft).toBeUndefined()
    // @ts-expect-error -- magneticSnappingEnabled is retired; the menus subscribe themselves (#738)
    expect(props.magneticSnappingEnabled).toBeUndefined()
    // @ts-expect-error -- onToggleMagneticSnapping is retired; the menus call the command (#738)
    expect(props.onToggleMagneticSnapping).toBeUndefined()
  })

  // #738 (S6 of #647), PR 6: the Space drag's frame preview is in the `interaction` slice, and the
  // flow host reads it there. The hook returns its pointer handler only, and the host takes no
  // preview from Inner.
  it('do not keep the Space drag preview in the hook or in the host props', () => {
    const drag = {} as ReturnType<typeof useWorkspaceCanvasSpaceDrag>
    const hostProps = {} as ComponentProps<typeof CanvasFlowHost>

    // @ts-expect-error -- spaceFramePreview is retired; the host reads spaceDragFramePreview from the slice (#738)
    expect(drag.spaceFramePreview).toBeUndefined()
    // @ts-expect-error -- spaceDragFramePreview is retired as a prop; the host reads it from the slice (#738)
    expect(hostProps.spaceDragFramePreview).toBeUndefined()
  })

  // S7 (#647), PR 8, Decision 8: the node store returns no writer. Every consumer takes the node
  // writer from `useCanvasNodeWriter()`. Each name is pinned twice: by a directive on a read (an
  // unused directive fails `pnpm check`) and by key, because a directive is consumed by any error on
  // its line.
  it('do not return the node writer from the node store', () => {
    const store = {} as UseWorkspaceCanvasNodesStoreResult

    // @ts-expect-error -- setNodes is retired; take the writer from useCanvasNodeWriter (#647 S7)
    expect(store.setNodes).toBeUndefined()
    // @ts-expect-error -- updateCanvasDocument is retired; take the writer from useCanvasNodeWriter (#647 S7)
    expect(store.updateCanvasDocument).toBeUndefined()
    // @ts-expect-error -- upsertNode is retired; it had no caller (#647 S7)
    expect(store.upsertNode).toBeUndefined()

    expectTypeOf<
      'setNodes' extends keyof UseWorkspaceCanvasNodesStoreResult ? true : false
    >().toEqualTypeOf<false>()
    expectTypeOf<
      'updateCanvasDocument' extends keyof UseWorkspaceCanvasNodesStoreResult ? true : false
    >().toEqualTypeOf<false>()
    expectTypeOf<
      'upsertNode' extends keyof UseWorkspaceCanvasNodesStoreResult ? true : false
    >().toEqualTypeOf<false>()
  })

  // #647 S9 (PR 1): input state goes to its owner. The Shift key is private state of the view and
  // the pointer handlers read `event.shiftKey`; the Space navigation cursor is in the canvas
  // store's `ui` slice, per workspace. The canvas state keeps none of them, so no other hook can
  // be handed a channel into them.
  it('do not keep the Shift key or the Space navigation cursor in the canvas state', () => {
    const canvasState = {} as ReturnType<typeof useWorkspaceCanvasState>

    // @ts-expect-error -- isShiftPressed is retired; the view observes Shift itself (#647 S9)
    expect(canvasState.isShiftPressed).toBeUndefined()
    // @ts-expect-error -- setIsShiftPressed is retired; only useShiftKeyHeld sets it (#647 S9)
    expect(canvasState.setIsShiftPressed).toBeUndefined()
    // @ts-expect-error -- isShiftPressedRef is retired; a pointer handler reads event.shiftKey (#647 S9)
    expect(canvasState.isShiftPressedRef).toBeUndefined()
    // @ts-expect-error -- spaceNavigationAnchorIdRef is retired; read ui.spaceNavigationAnchorId (#647 S9)
    expect(canvasState.spaceNavigationAnchorIdRef).toBeUndefined()
  })

  it('do not hand out the pane-click suppression or the label filter setter', () => {
    const paneClick = {} as ReturnType<typeof useIgnoredPaneClick>
    const labelFilter = {} as ReturnType<typeof useWorkspaceCanvasLabelColorFilter>

    // @ts-expect-error -- ignoreNextPaneClickRef is retired; call consumeIgnoredPaneClick (#647 S9)
    expect(paneClick.ignoreNextPaneClickRef).toBeUndefined()
    // @ts-expect-error -- setLabelColorFilter is retired; call toggleLabelColorFilter (#647 S9)
    expect(labelFilter.setLabelColorFilter).toBeUndefined()
  })

  // #647 S9 (PR 2): the marquee session lives in the canvas store's `interaction` slice, written
  // only by the marquee's owner. The canvas state keeps no ref to it.
  it('do not keep the marquee session in the canvas state', () => {
    const canvasState = {} as ReturnType<typeof useWorkspaceCanvasState>

    // @ts-expect-error -- selectionDraftRef is retired; read interaction.selectionDraft (#647 S9)
    expect(canvasState.selectionDraftRef).toBeUndefined()
  })

  // #647 S9 (PR 2): the node drag gesture's shared facts (pointer anchor, exclusive anchor,
  // dragging flag, baselines) live in `interaction.nodeDrag`. The session and the node store hand
  // out no ref to them, and the reset hook that cleared the exclusive anchor is gone.
  it('do not hand out refs to the node drag gesture from the session or the node store', () => {
    const session = {} as WorkspaceCanvasNodeDragSession
    const store = {} as UseWorkspaceCanvasNodesStoreResult

    // @ts-expect-error -- nodeDragPointerAnchorRef is retired; read interaction.nodeDrag (#647 S9)
    expect(session.nodeDragPointerAnchorRef).toBeUndefined()
    // @ts-expect-error -- dragBaselinePositionByIdRef is retired; read interaction.nodeDrag (#647 S9)
    expect(session.dragBaselinePositionByIdRef).toBeUndefined()
    // @ts-expect-error -- dragBaselineSpaceRectByIdRef is retired; read interaction.nodeDrag (#647 S9)
    expect(session.dragBaselineSpaceRectByIdRef).toBeUndefined()
    // @ts-expect-error -- isNodeDraggingRef is retired; read interaction.nodeDrag (#647 S9)
    expect(store.isNodeDraggingRef).toBeUndefined()
    // @ts-expect-error -- pendingScrollbackByNodeRef is private to the node store (#647 S9)
    expect(store.pendingScrollbackByNodeRef).toBeUndefined()
  })

  it('do not keep a reset hook for the exclusive drag anchor', () => {
    // @ts-expect-error -- useWorkspaceCanvasWorkspaceReset is retired; the anchor is in the store (#647 S9)
    expect(({} as typeof workspaceCanvasHooks).useWorkspaceCanvasWorkspaceReset).toBeUndefined()
  })
})

// #647 S9 (PR 4): the document reaches the canvas by subscription, and Inner subscribes to
// nothing. The canvas takes no document prop and no callback that writes "the active workspace":
// it writes through the document commands bound to its own workspace. Each directive fails
// `pnpm check` as unused the day its name comes back.
describe('the document props of the canvas', () => {
  it('are not part of the canvas props', () => {
    const props = {} as WorkspaceCanvasProps

    // @ts-expect-error -- nodes is retired; leaves subscribe with useCanvasDocument (#647 S9)
    expect(props.nodes).toBeUndefined()
    // @ts-expect-error -- spaces is retired; leaves subscribe with useCanvasDocument (#647 S9)
    expect(props.spaces).toBeUndefined()
    // @ts-expect-error -- isMinimapVisible is retired; the minimap dock subscribes itself (#647 S9)
    expect(props.isMinimapVisible).toBeUndefined()
    // @ts-expect-error -- onActiveSpaceChange is retired; use the bound setActiveSpace (#647 S9)
    expect(props.onActiveSpaceChange).toBeUndefined()
    // @ts-expect-error -- onMinimapVisibilityChange is retired; use the bound setMinimapVisible (#647 S9)
    expect(props.onMinimapVisibilityChange).toBeUndefined()
    // @ts-expect-error -- onAppendSpaceArchiveRecord is retired; use the bound appendSpaceArchiveRecord (#647 S9)
    expect(props.onAppendSpaceArchiveRecord).toBeUndefined()
  })

  it('are not part of the canvas view props or the node store parameters', () => {
    const viewProps = {} as WorkspaceCanvasViewProps
    const params = {} as UseWorkspaceCanvasNodesStoreParams

    // @ts-expect-error -- isMinimapVisible is retired; the minimap dock subscribes itself (#647 S9)
    expect(viewProps.isMinimapVisible).toBeUndefined()
    // @ts-expect-error -- onMinimapVisibilityChange is retired; the dock writes the bound command (#647 S9)
    expect(viewProps.onMinimapVisibilityChange).toBeUndefined()
    // @ts-expect-error -- onAppendSpaceArchiveRecord is retired; the windows leaf writes the bound command (#647 S9)
    expect(viewProps.onAppendSpaceArchiveRecord).toBeUndefined()
    // @ts-expect-error -- canConvertSelectedNoteToTask is retired; the menus subscribe to the selection (#647 S9)
    expect(viewProps.canConvertSelectedNoteToTask).toBeUndefined()
    // @ts-expect-error -- nodes is retired; the node store reads the document when it runs (#647 S9)
    expect(params.nodes).toBeUndefined()
  })

  it('are not part of the host props', () => {
    const hostProps = {} as ComponentProps<typeof CanvasFlowHost>

    // @ts-expect-error -- committedNodes is retired; the host subscribes to the document (#647 S9)
    expect(hostProps.committedNodes).toBeUndefined()
  })
})
