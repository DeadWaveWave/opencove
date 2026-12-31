import type {
  AgentNodeData,
  Point,
  Size,
  TaskPriority,
  TerminalNodeData,
  WorkspaceNodeKind,
  WorkspaceSpaceRect,
} from '../../types'
import type {
  AgentSettings,
  StandardWindowSizeBucket,
} from '@contexts/settings/domain/agentSettings'
import type { UnfinishedAgentRun } from '@contexts/workspace/domain/workspaceNodeRuntimeStatus'
import type { TerminalClientDisplayCalibration } from '@contexts/settings/domain/terminalDisplayCalibration'
import type { MountDto, TerminalPtyGeometry, TerminalRuntimeKind } from '@shared/contracts/dto'
import type { LabelColor } from '@shared/types/labelColor'
import type { SpaceBoundary } from '@shared/types/spaceBoundary'
import type { TerminalPtyGeometryDisplayMetrics } from '@contexts/workspace/domain/terminalPtyGeometry'
import type { CanvasCollapseState } from '../../utils/canvasCollapse'
import type { ManagedClaudeLifecycleReceipt } from '@shared/contracts/managedClaudeLaunch'

export type WorkspaceCanvasMessageTone = 'info' | 'warning' | 'error'

export type ShowWorkspaceCanvasMessage = (
  message: string,
  tone?: WorkspaceCanvasMessageTone,
) => void

export interface WorkspaceCanvasProps {
  workspaceId: string
  onShowMessage?: ShowWorkspaceCanvasMessage
  workspacePath: string
  environmentVariables?: Record<string, string>
  worktreesRoot: string
  /**
   * The Space the shell's sidebar asked for: navigation intent, like the focus request below. The
   * document itself reaches the canvas by subscription (S9 of #647), and the canvas writes the
   * active Space, the minimap flag and the archive records through the commands bound to its own
   * workspace.
   */
  activeSpaceId: string | null
  onOpenSpaceContextMenu?: (spaceId: string, anchor: { x: number; y: number }) => void
  shortcutsEnabled?: boolean
  agentSettings: AgentSettings
  /**
   * The app's settings as they are when it is called. Commands read through it when they run,
   * so a settings change reaches them without renewing them. Stable: a canvas takes it once.
   */
  readAgentSettings: () => AgentSettings
  /** For rendering (the terminal windows draw with it). */
  terminalDisplayCalibration?: TerminalClientDisplayCalibration | null
  /**
   * The calibration when a command runs (a launch's geometry). It flips through `null` on every
   * re-check, so no command may be bound to the value of a render. Absent: none applies.
   */
  readTerminalDisplayCalibration?: () => TerminalClientDisplayCalibration | null
  /**
   * The shell's recovery of a window that could not start (#427). The terminal commands
   * `retryPreparation` and `approveFolder` act through them, with the node id (and the folder the
   * window names); a rejection reaches the window, which shows it. Stable: a canvas takes each once.
   */
  retryNodePreparation?: (nodeId: string) => Promise<void>
  approveNodeFolder?: (nodeId: string, folder: string) => Promise<void>
  onChangePreserveWindowSizesOnArrange: (enabled: boolean) => void
  isFocusNodeTargetZoomPreviewing?: boolean
  /**
   * What the user asked the camera to do, from the shell: a request is served once, however many
   * times the canvas renders with it, and a new request is a new object (#821, D5). Absent: none.
   */
  focusRequest?: CanvasFocusRequest | null
}

/**
 * A request to move the camera. `sequence` counts the shell's requests, so the same target asked
 * for again is a new request. The shell's request type has these fields and a workspace id.
 */
export type CanvasFocusRequest =
  | {
      kind: 'node'
      nodeId: string
      sequence: number
      /** Locating a node preserves input focus unless the caller explicitly requests it. */
      focusInput?: boolean
    }
  | { kind: 'space'; spaceId: string; sequence: number }

export interface WorkspaceCanvasInnerProps extends WorkspaceCanvasProps {
  terminalDisplayMetrics: TerminalPtyGeometryDisplayMetrics
}

export interface PaneContextMenuState {
  kind: 'pane'
  x: number
  y: number
  flowX: number
  flowY: number
  /** Window creation anchor; raw flow coordinates remain authoritative for space/menu actions. */
  creationAnchor?: Point
}

export interface SelectionContextMenuState {
  kind: 'selection'
  x: number
  y: number
  nodeId?: string
  /** Ephemeral runtime-owned close action for the compact window under the pointer. */
  closeWindow?: () => void
}

export type ContextMenuState = PaneContextMenuState | SelectionContextMenuState

export interface SpaceActionMenuState {
  spaceId: string
  x: number
  y: number
}

export type SpaceWorktreeOperationPhase = 'draft' | 'running' | 'error'

export interface SpaceWorktreeOperationState {
  id: string
  spaceId: string
  initialViewMode: 'create' | 'archive'
  anchor: { x: number; y: number }
  phase: SpaceWorktreeOperationPhase
}

export interface SelectionDraftState {
  startX: number
  startY: number
  currentX: number
  currentY: number
  pointerId: number
  toggleSelection: boolean
  selectedNodeIdsAtStart: string[]
  selectedSpaceIdsAtStart: string[]
  startSpaceId: string | null
  phase: 'active' | 'settling'
}

export interface SpaceTargetMountPickerState {
  nodeIds: readonly string[]
  rect: WorkspaceSpaceRect | null
  mounts: MountDto[]
  selectedMountId: string
  anchor: { x: number; y: number }
}

export interface SpaceVisual {
  id: string
  name: string
  directoryPath: string
  targetMountId: string | null
  parentSpaceId: string | null
  boundary: SpaceBoundary | null
  sortOrder: number
  labelColor: LabelColor | null
  rect: WorkspaceSpaceRect
  hasExplicitRect: boolean
}

export interface SpaceDragState {
  isCollapsed?: boolean
  collapseState?: CanvasCollapseState
  pointerId: number
  spaceId: string
  startFlow: Point
  startClient: Point
  shiftKey: boolean
  initialRect: WorkspaceSpaceRect
  allNodePositions: Map<string, Point>
  initialNodePositions: Map<string, Point>
  ownedBounds: { left: number; top: number; right: number; bottom: number } | null
  minimumSize?: { width: number; height: number }
  handle:
    | { kind: 'move' }
    | {
        kind: 'resize'
        edges: Partial<Record<'top' | 'right' | 'bottom' | 'left', true>>
      }
}

export type TrackpadGestureAction = 'pan' | 'pinch'
export type TrackpadGestureTarget = 'canvas' | 'node'
export type CanvasWheelGesturePhase = 'active' | 'settling'

export interface CanvasWheelGestureSessionState {
  action: TrackpadGestureAction
  owner: TrackpadGestureTarget
  phase: CanvasWheelGesturePhase
  lastTimestamp: number
}

export type TrackpadGestureLockState = CanvasWheelGestureSessionState

export interface RoleCreatorState {
  anchor: Point
  mode: 'create' | 'edit'
  roleId: string | null
  name: string
  description: string
  promptTemplate: string
  inputHint: string
  outputFormat: string
  isCreating: boolean
  error: string | null
  /** Every required field that is empty, shown on its field at once. */
  fieldErrors?: { name?: string; promptTemplate?: string }
}

export interface TaskEditorState {
  nodeId: string
  initialTitle: string
  initialAutoGeneratedTitle: boolean
  titleGeneratedInEditor: boolean
  title: string
  requirement: string
  priority: TaskPriority
  selectedTags: string[]
  autoGenerateTitle: boolean
  isGeneratingTitle: boolean
  isSaving: boolean
  error: string | null
}

export interface NodeDeleteConfirmationState {
  nodeIds: string[]
  primaryNodeKind: WorkspaceNodeKind
  primaryNodeTitle: string
  emptyingSpaces: Array<{
    id: string
    name: string
  }>
  /** The run that closing the window would stop: the close shortcut asks. Null for a deletion. */
  unfinishedAgentRun: UnfinishedAgentRun | null
}

export interface SpaceWorktreeMismatchDropWarningState {
  spaceId: string
  spaceName: string
  agentCount: number
  terminalCount: number
  anchor: { x: number; y: number }
}

/** The drop that Continue applies after the warning: what the ownership finalizer was given. */
export interface SpaceWorktreeMismatchPendingDrop {
  draggedNodeIds: string[]
  draggedNodePositionById: Map<string, { x: number; y: number }>
  dragStartNodePositionById: Map<string, { x: number; y: number }>
  dragStartAllNodePositionById?: Map<string, { x: number; y: number }>
  dragStartSpaceRectById?: Map<string, WorkspaceSpaceRect>
  dropFlowPoint: { x: number; y: number }
  spaceRectOverrideById?: ReadonlyMap<string, WorkspaceSpaceRect> | null
}

export interface CreateNodeInput {
  nodeId?: string
  sessionId: string
  managedClaudeLifecycle?: ManagedClaudeLifecycleReceipt
  profileId?: string | null
  runtimeKind?: TerminalRuntimeKind
  terminalGeometry?: TerminalPtyGeometry | null
  /** The bucket the caller read when its launch started; the settings at the call otherwise. */
  standardWindowSizeBucket?: StandardWindowSizeBucket
  workerBinding?: TerminalNodeData['workerBinding']
  title: string
  anchor: Point
  kind: 'terminal' | 'agent'
  agent?: AgentNodeData | null
  executionDirectory?: string | null
  expectedDirectory?: string | null
  placement?: NodePlacementOptions
}

export type NodePlacementDirection = 'right' | 'down' | 'left' | 'up'

export interface NodePlacementOptions {
  targetSpaceRect?: WorkspaceSpaceRect | null
  preferredDirection?: NodePlacementDirection
  // Flow-space rectangles that new nodes should avoid overlapping (e.g. in-space overlays).
  avoidRects?: WorkspaceSpaceRect[]
}

export interface NodeCreationPlacementOptions extends NodePlacementOptions {
  focusViewportOnCreate?: boolean
  sizeOverride?: Size
}

export interface WorkspaceCanvasQuickPreviewState {
  spaceId: string
  mountId: string | null
  uri: string
  title: string
  kind: 'document' | 'image' | 'audio' | 'video'
  rect: WorkspaceSpaceRect
  createAnchor: Point
  createPlacement?: NodeCreationPlacementOptions
  naturalWidth?: number | null
  naturalHeight?: number | null
}
