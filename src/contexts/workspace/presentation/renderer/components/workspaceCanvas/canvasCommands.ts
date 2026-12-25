import type { RoleTemplateId } from './roleTemplates'
import type * as React from 'react'
import type { Node } from '@xyflow/react'
import type { WorkspacePathOpenerRef } from '@shared/contracts/dto'
import type { LabelColor, NodeLabelColorOverride } from '@shared/types/labelColor'
import type { AgentNodeData, Point, TerminalNodeData } from '../../types'
import type { WorkspaceArrangeStyle } from '../../utils/workspaceArrange'
import type { SpaceFrameHandleMode } from '../../utils/spaceLayout'
import type { SpaceExplorerOpenDocumentBlock } from './hooks/useSpaceExplorer.guards'
import type {
  CreateNodeInput,
  ShowWorkspaceCanvasMessage,
  SpaceWorktreeOperationPhase,
  WorkspaceCanvasProps,
} from './types'
import type { WorkspaceCanvasActionKind } from './view/WorkspaceCanvasActionBar'
import type { SpaceExplorerClipboardItem } from './view/WorkspaceSpaceExplorerOverlay.operations'

// What the chrome of the canvas calls to act (S9 of #647): the menus, the windows, the action bar,
// the top overlays, the Space overlay and the shortcuts. Types only. The commands are composed once
// in `WorkspaceCanvasInner` from the functions of its feature hooks, per family and by function
// identity (S7's pattern), and read from context by the leaf that calls them, so no callback is
// threaded through the host and the view. Like the node commands, each reads the canvas, the
// selection and the settings when it runs, for the workspace of the render that made it; the object
// and each family keep their identity until the workspace or its configuration changes.

type FlowPoint = { x: number; y: number }
type QuickCommand = WorkspaceCanvasProps['agentSettings']['quickCommands'][number]
type QuickPhrase = WorkspaceCanvasProps['agentSettings']['quickPhrases'][number]

/** Creating windows and Spaces, from the action bar, the context menus and the shortcuts. */
export interface CanvasCreateCommands {
  atViewportCenter(kind: WorkspaceCanvasActionKind): void | Promise<void>
  atPoint(kind: WorkspaceCanvasActionKind, point: FlowPoint): void | Promise<void>
  /** Closes the transient UI (the context menu, a Space rename) before an action bar gesture. */
  clearTransientUi(): void
  /** The name of the Space under a screen point, for the drop preview of the action bar. */
  resolveDropTargetLabel(point: FlowPoint): string | null
  terminalFromMenu(): Promise<void>
  noteFromMenu(): void
  websiteFromMenu(): void
  pluginFromMenu(pluginId: string): void
  taskFromMenu(): void
  runQuickCommand(command: QuickCommand): Promise<void>
  insertQuickPhrase(phrase: QuickPhrase): void
  openQuickMenuSettings(): void
  /** The node store's creators that the keyboard shortcuts use. */
  createNodeForSession(input: CreateNodeInput): Promise<Node<TerminalNodeData> | null>
  createNoteNode(anchor: Point): Node<TerminalNodeData> | null
}

export interface CanvasAgentCommands {
  openLauncher(): void
  openLauncherForProvider(provider: AgentNodeData['provider']): void
  launchAtFlowPosition(anchor: FlowPoint): Promise<void>
}

export interface CanvasRoleActionCommands {
  openCreator(): void
  runFromMenu(roleId: string): void
  openEditor(roleId: string): void
  deleteRole(roleId: string): void
  closeCreator(): void
  create(): void
  createFromTemplate(templateId: RoleTemplateId): void
}

export interface CanvasArrangeCommands {
  all(style?: WorkspaceArrangeStyle): void
  canvas(style?: WorkspaceArrangeStyle): void
  inSpace(spaceId: string, style?: WorkspaceArrangeStyle): void
  /**
   * The windows that are selected when it runs, and those in the selected Spaces; nothing else
   * moves out of their way.
   */
  selection(): void
  setPreserveSizes(enabled: boolean): void
}

export interface CanvasCameraCommands {
  /** Shows every window and Space; the same zoom again returns to where the camera was. */
  zoomToFit(): void
  /** Shows one window as large as it reads best; again returns. */
  zoomToWindow(nodeId: string): void
  /** The focused window, or everything selected; again returns. */
  zoomToSelection(): void
  back(): void
  forward(): void
}

export interface CanvasSpaceCommands {
  createFromSelection(): void
  createFromDirectory(nodeId: string): void
  createChild(
    parentSpaceId: string,
    options?: { anchor?: FlowPoint | null; nodeIds?: string[] },
  ): string | null
  createEmptyAtPoint(point: FlowPoint): void | Promise<void>
  confirmMountPicker(): void
  cancelMountPicker(): void
  activate(spaceId: string): void
  activateAll(): void
  /** Keyboard node navigation moves the active Space with the focus. */
  setActiveFromNavigation(spaceId: string | null): void
  commitRename(spaceId: string): void
  /** Up close, where a Space can be read, its title renames it. */
  startRename(spaceId: string): void
  /** Far away a Space's name is a way in: it flies to the Space. */
  focusInViewport(spaceId: string, options?: { minZoom?: number }): boolean
  setLabelColor(spaceId: string, labelColor: LabelColor | null): void
  dragHandlePointerDown(
    event: React.PointerEvent<HTMLDivElement> | React.MouseEvent<HTMLDivElement>,
    spaceId: string,
    options?: { mode?: SpaceFrameHandleMode },
  ): void
  openActionMenu(spaceId: string, anchor: FlowPoint): void
  copyPath(spaceId: string): Promise<void> | void
  openPath(spaceId: string, openerId: WorkspacePathOpenerRef): Promise<void> | void
  /** The shell's menu for a Space (the sidebar's), from the Space switcher. */
  openContextMenu?(spaceId: string, anchor: FlowPoint): void
}

export interface CanvasWorktreeCommands {
  openCreate(spaceId: string, anchor: FlowPoint): void
  openArchive(spaceId: string, anchor: FlowPoint): void
  close(operationId: string): void
  setPhase(operationId: string, phase: SpaceWorktreeOperationPhase): void
  updateDirectory(
    spaceId: string,
    directoryPath: string,
    options?: {
      markNodeDirectoryMismatch?: boolean
      archiveSpace?: boolean
      renameSpaceTo?: string
    },
  ): void
  getBlockingNodes(spaceId: string): { agentNodeIds: string[]; terminalNodeIds: string[] }
  closeNodes(nodeIds: string[]): Promise<void>
}

type ExplorerPlacementOptions = {
  explorerPlacementPx?: { left: number; top: number; width: number; height: number }
}

export interface CanvasExplorerCommands {
  toggle(spaceId: string): void
  close(): void
  setClipboard(next: SpaceExplorerClipboardItem | null): void
  findBlockingOpenDocument(uri: string): SpaceExplorerOpenDocumentBlock | null
  preview(spaceId: string, uri: string, options?: ExplorerPlacementOptions): void
  open(spaceId: string, uri: string, options?: ExplorerPlacementOptions): void
  dismissQuickPreview(): void
  materializeQuickPreview(): void
  beginQuickPreviewDrag(event: React.MouseEvent<HTMLElement>): void
}

export interface CanvasSelectionCommands {
  clear(): void
  /** Adds one window to the selection, or takes it out again. */
  toggleWindow(nodeId: string): void
  /** Converts the note that is the only selected window when it runs. */
  convertSelectedNote(): void
  /** Sets the label colour of the windows and the Spaces that are selected when it runs. */
  setLabelColorOverride(override: NodeLabelColorOverride): void
  /** Asks before it closes the windows that are selected when it runs. */
  requestClose(): void
}

export interface CanvasTaskWindowCommands {
  closeEditor(): void
  generateEditorTitle(): Promise<void>
  saveEdits(): Promise<void>
  confirmDelete(): Promise<void>
}

export interface CanvasDropCommands {
  cancelWorktreeMismatch(): void
  continueWorktreeMismatch(): void
}

export interface CanvasShellCommands {
  /** The shell's message callback, absent when the host passes none. */
  readonly showMessage?: ShowWorkspaceCanvasMessage
}

/** The whole surface: twelve families. No ref, no setter, and no state. */
export interface CanvasCommands {
  readonly create: CanvasCreateCommands
  readonly agents: CanvasAgentCommands
  readonly roles: CanvasRoleActionCommands
  readonly arrange: CanvasArrangeCommands
  readonly camera: CanvasCameraCommands
  readonly spaces: CanvasSpaceCommands
  readonly worktrees: CanvasWorktreeCommands
  readonly explorer: CanvasExplorerCommands
  readonly selection: CanvasSelectionCommands
  readonly tasks: CanvasTaskWindowCommands
  readonly drops: CanvasDropCommands
  readonly shell: CanvasShellCommands
}
