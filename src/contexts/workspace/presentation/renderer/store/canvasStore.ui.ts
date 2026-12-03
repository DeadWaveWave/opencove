import type {
  ContextMenuState,
  NodeDeleteConfirmationState,
  RoleCreatorState,
  SpaceActionMenuState,
  SpaceTargetMountPickerState,
  SpaceWorktreeMismatchDropWarningState,
  SpaceWorktreeMismatchPendingDrop,
  SpaceWorktreeOperationPhase,
  SpaceWorktreeOperationState,
  TaskEditorState,
  WorkspaceCanvasQuickPreviewState,
} from '../components/workspaceCanvas/types'
import type { SpaceExplorerClipboardItem } from '../components/workspaceCanvas/view/WorkspaceSpaceExplorerOverlay.operations'
import type { CollapseArrangeSnapshot } from '../utils/canvasCollapseArrange'
import type { DetectedCanvasInputMode } from '../utils/inputModality'
import type { CanvasSliceWrite } from './canvasStore'

/** The warning of a drop onto a Space of another directory, and the drop it would apply. One value. */
export interface CanvasWorktreeMismatchDrop {
  readonly warning: SpaceWorktreeMismatchDropWarningState
  readonly pending: SpaceWorktreeMismatchPendingDrop
}

export interface CanvasUiState {
  readonly contextMenu: ContextMenuState | null
  readonly spaceActionMenu: SpaceActionMenuState | null
  readonly spaceRename: { readonly spaceId: string; readonly draft: string } | null
  readonly spaceTargetMountPicker: SpaceTargetMountPickerState | null
  readonly taskEditor: TaskEditorState | null
  readonly roleCreator: RoleCreatorState | null
  readonly nodeDeleteConfirmation: NodeDeleteConfirmationState | null
  /**
   * The Space the keyboard "next Space" shortcut last navigated to. It is per workspace: the store
   * is recreated on a switch, and an id from another workspace never names a Space here.
   */
  readonly spaceNavigationAnchorId: string | null
  /**
   * The window a creator asked to focus once the canvas can take the camera. It is per workspace:
   * the store is recreated on a switch, so a creation made in one workspace never focuses after
   * the user left it and came back.
   */
  readonly pendingNodeFocusId: string | null
  /** The Space whose explorer is open. Per workspace: the explorer closes on a switch. */
  readonly explorerSpaceId: string | null
  /**
   * The file preview of the open explorer. It is always inside the explorer's Space
   * (`quickPreview.spaceId === explorerSpaceId`): the commands keep it so, which is what the
   * dismiss effects of the explorer hook used to do a render later.
   */
  readonly quickPreview: WorkspaceCanvasQuickPreviewState | null
  /** The copied or cut explorer entry. A session value: the provider carries it across a switch. */
  readonly explorerClipboard: SpaceExplorerClipboardItem | null
  /** The create and archive worktree windows that are open, in the order they were opened. */
  readonly worktreeOperations: readonly SpaceWorktreeOperationState[]
  /** The id the next operation gets. */
  readonly nextWorktreeOperationId: number
  readonly worktreeMismatchDrop: CanvasWorktreeMismatchDrop | null
  /** What the Space's last collapse-and-arrange can be undone to, by Space. */
  readonly collapseUndo: ReadonlyMap<string, CollapseArrangeSnapshot>
  /** What the wheel detector last saw. A device value: the provider carries it across a switch. */
  readonly detectedInputMode: DetectedCanvasInputMode
  /** Whether the canvas owns the wheel for the gesture that is running. */
  readonly wheelGestureCaptureActive: boolean
}

/** What a store starts with besides empty: the values that outlive a workspace switch (D4 of #821). */
export interface CanvasUiInitialState {
  readonly explorerClipboard?: SpaceExplorerClipboardItem | null
  readonly detectedInputMode?: DetectedCanvasInputMode
}

export type CanvasUiDialogKey =
  | 'spaceTargetMountPicker'
  | 'taskEditor'
  | 'roleCreator'
  | 'nodeDeleteConfirmation'

type DialogValue<K extends CanvasUiDialogKey> = NonNullable<CanvasUiState[K]>

export interface CanvasUiCommands {
  /** Also clears `spaceActionMenu`, so the two menus are never open together. */
  openContextMenu(menu: ContextMenuState): void
  /** Also clears `contextMenu`. */
  openSpaceActionMenu(menu: SpaceActionMenuState): void
  closeContextMenu(): void
  closeSpaceActionMenu(): void
  closeMenus(): void
  openDialog<K extends CanvasUiDialogKey>(key: K, value: DialogValue<K>): void
  /** A no-op while the dialog is closed, so an async completion never reopens it. */
  updateDialog<K extends CanvasUiDialogKey>(
    key: K,
    recipe: (current: DialogValue<K>) => DialogValue<K>,
  ): void
  closeDialog(key: CanvasUiDialogKey): void
  /** Also clears `contextMenu`. */
  startSpaceRename(spaceId: string, draft: string): void
  /** A no-op while no rename is open. */
  setSpaceRenameDraft(draft: string): void
  cancelSpaceRename(): void
  /** An equal id is a no-op. */
  setSpaceNavigationAnchor(spaceId: string | null): void
  /** An equal id is a no-op. */
  setPendingNodeFocus(nodeId: string | null): void
  /** Clears the pending focus when it still names `nodeId`; a newer request stays. */
  clearPendingNodeFocus(nodeId: string): void
  /**
   * Opens the explorer of a Space (the id is trimmed; an empty one opens nothing). Another Space
   * clears the preview; the Space that is already open is a no-op.
   */
  openExplorer(spaceId: string): void
  /** Closes the explorer when `spaceId` is the open one, and opens it otherwise. */
  toggleExplorer(spaceId: string): void
  /** Closes the explorer and clears its preview; a no-op while none is open. */
  closeExplorer(): void
  /** A preview of a Space other than the open one is refused, so the preview never outlives it. */
  setQuickPreview(preview: WorkspaceCanvasQuickPreviewState | null): void
  setExplorerClipboard(item: SpaceExplorerClipboardItem | null): void
  /**
   * Opens a draft operation beside the running ones, closes the Space action menu, and returns the
   * id of the new operation.
   */
  openWorktreeOperation(
    spaceId: string,
    initialViewMode: SpaceWorktreeOperationState['initialViewMode'],
    anchor: { x: number; y: number },
  ): string
  /** A no-op for an operation that is not open. */
  closeWorktreeOperation(operationId: string): void
  /** A no-op for an operation that is not open, so a late completion never reopens it. */
  setWorktreeOperationPhase(operationId: string, phase: SpaceWorktreeOperationPhase): void
  openWorktreeMismatchDrop(
    warning: SpaceWorktreeMismatchDropWarningState,
    pending: SpaceWorktreeMismatchPendingDrop,
  ): void
  /** Closes the warning and returns the drop it held: once, and null when none is open. */
  resolveWorktreeMismatchDrop(): SpaceWorktreeMismatchPendingDrop | null
  recordCollapseUndo(spaceId: string, snapshot: CollapseArrangeSnapshot): void
  discardCollapseUndo(spaceId: string): void
  setDetectedInputMode(mode: DetectedCanvasInputMode): void
  setWheelGestureCapture(active: boolean): void
}

export function createInitialCanvasUiState(initial: CanvasUiInitialState = {}): CanvasUiState {
  return {
    contextMenu: null,
    spaceActionMenu: null,
    spaceRename: null,
    spaceTargetMountPicker: null,
    taskEditor: null,
    roleCreator: null,
    nodeDeleteConfirmation: null,
    spaceNavigationAnchorId: null,
    pendingNodeFocusId: null,
    explorerSpaceId: null,
    quickPreview: null,
    explorerClipboard: initial.explorerClipboard ?? null,
    worktreeOperations: [],
    nextWorktreeOperationId: 0,
    worktreeMismatchDrop: null,
    collapseUndo: new Map(),
    detectedInputMode: initial.detectedInputMode ?? 'mouse',
    wheelGestureCaptureActive: false,
  }
}

function closeExplorerIn(ui: CanvasUiState): CanvasUiState {
  return ui.explorerSpaceId === null && ui.quickPreview === null
    ? ui
    : { ...ui, explorerSpaceId: null, quickPreview: null }
}

function openExplorerIn(ui: CanvasUiState, spaceId: string): CanvasUiState {
  return ui.explorerSpaceId === spaceId
    ? ui
    : { ...ui, explorerSpaceId: spaceId, quickPreview: null }
}

export function createCanvasUiCommands(write: CanvasSliceWrite<CanvasUiState>): CanvasUiCommands {
  return {
    openContextMenu: menu => write(ui => ({ ...ui, contextMenu: menu, spaceActionMenu: null })),
    openSpaceActionMenu: menu => write(ui => ({ ...ui, spaceActionMenu: menu, contextMenu: null })),
    closeContextMenu: () =>
      write(ui => (ui.contextMenu === null ? ui : { ...ui, contextMenu: null })),
    closeSpaceActionMenu: () =>
      write(ui => (ui.spaceActionMenu === null ? ui : { ...ui, spaceActionMenu: null })),
    closeMenus: () =>
      write(ui =>
        ui.contextMenu === null && ui.spaceActionMenu === null
          ? ui
          : { ...ui, contextMenu: null, spaceActionMenu: null },
      ),
    openDialog: (key, value) => write(ui => ({ ...ui, [key]: value })),
    updateDialog: (key, recipe) =>
      write(ui => {
        const current = ui[key]
        if (current === null) {
          return ui
        }
        const next = recipe(current)
        return next === current ? ui : { ...ui, [key]: next }
      }),
    closeDialog: key => write(ui => (ui[key] === null ? ui : { ...ui, [key]: null })),
    startSpaceRename: (spaceId, draft) =>
      write(ui => ({ ...ui, spaceRename: { spaceId, draft }, contextMenu: null })),
    setSpaceRenameDraft: draft =>
      write(ui =>
        ui.spaceRename === null || ui.spaceRename.draft === draft
          ? ui
          : { ...ui, spaceRename: { ...ui.spaceRename, draft } },
      ),
    cancelSpaceRename: () =>
      write(ui => (ui.spaceRename === null ? ui : { ...ui, spaceRename: null })),
    setSpaceNavigationAnchor: spaceId =>
      write(ui =>
        ui.spaceNavigationAnchorId === spaceId ? ui : { ...ui, spaceNavigationAnchorId: spaceId },
      ),
    setPendingNodeFocus: nodeId =>
      write(ui => (ui.pendingNodeFocusId === nodeId ? ui : { ...ui, pendingNodeFocusId: nodeId })),
    clearPendingNodeFocus: nodeId =>
      write(ui => (ui.pendingNodeFocusId === nodeId ? { ...ui, pendingNodeFocusId: null } : ui)),
    openExplorer: spaceId => {
      const id = spaceId.trim()
      if (id.length > 0) {
        write(ui => openExplorerIn(ui, id))
      }
    },
    toggleExplorer: spaceId => {
      const id = spaceId.trim()
      if (id.length > 0) {
        write(ui => (ui.explorerSpaceId === id ? closeExplorerIn(ui) : openExplorerIn(ui, id)))
      }
    },
    closeExplorer: () => write(closeExplorerIn),
    setQuickPreview: preview =>
      write(ui =>
        ui.quickPreview === preview || (preview !== null && preview.spaceId !== ui.explorerSpaceId)
          ? ui
          : { ...ui, quickPreview: preview },
      ),
    setExplorerClipboard: item =>
      write(ui => (ui.explorerClipboard === item ? ui : { ...ui, explorerClipboard: item })),
    openWorktreeOperation: (spaceId, initialViewMode, anchor) => {
      let operationId = ''
      write(ui => {
        operationId = `space-worktree-${ui.nextWorktreeOperationId}`
        return {
          ...ui,
          spaceActionMenu: null,
          nextWorktreeOperationId: ui.nextWorktreeOperationId + 1,
          worktreeOperations: [
            ...ui.worktreeOperations.filter(operation => operation.phase === 'running'),
            { id: operationId, spaceId, initialViewMode, anchor, phase: 'draft' },
          ],
        }
      })
      return operationId
    },
    closeWorktreeOperation: operationId =>
      write(ui =>
        ui.worktreeOperations.some(operation => operation.id === operationId)
          ? {
              ...ui,
              worktreeOperations: ui.worktreeOperations.filter(
                operation => operation.id !== operationId,
              ),
            }
          : ui,
      ),
    setWorktreeOperationPhase: (operationId, phase) =>
      write(ui =>
        ui.worktreeOperations.some(
          operation => operation.id === operationId && operation.phase !== phase,
        )
          ? {
              ...ui,
              worktreeOperations: ui.worktreeOperations.map(operation =>
                operation.id === operationId ? { ...operation, phase } : operation,
              ),
            }
          : ui,
      ),
    openWorktreeMismatchDrop: (warning, pending) =>
      write(ui => ({ ...ui, worktreeMismatchDrop: { warning, pending } })),
    resolveWorktreeMismatchDrop: () => {
      let pending: SpaceWorktreeMismatchPendingDrop | null = null
      write(ui => {
        pending = ui.worktreeMismatchDrop?.pending ?? null
        return ui.worktreeMismatchDrop === null ? ui : { ...ui, worktreeMismatchDrop: null }
      })
      return pending
    },
    recordCollapseUndo: (spaceId, snapshot) =>
      write(ui =>
        ui.collapseUndo.get(spaceId) === snapshot
          ? ui
          : { ...ui, collapseUndo: new Map(ui.collapseUndo).set(spaceId, snapshot) },
      ),
    discardCollapseUndo: spaceId =>
      write(ui => {
        if (!ui.collapseUndo.has(spaceId)) {
          return ui
        }
        const collapseUndo = new Map(ui.collapseUndo)
        collapseUndo.delete(spaceId)
        return { ...ui, collapseUndo }
      }),
    setDetectedInputMode: mode =>
      write(ui => (ui.detectedInputMode === mode ? ui : { ...ui, detectedInputMode: mode })),
    setWheelGestureCapture: active =>
      write(ui =>
        ui.wheelGestureCaptureActive === active ? ui : { ...ui, wheelGestureCaptureActive: active },
      ),
  }
}
