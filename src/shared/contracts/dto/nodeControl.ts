import type { ManagedClaudeBindingObservation } from '../managedClaudeLaunch'
import type { NodeLineageProjection } from './nodeLineage'
import type { AgentProviderId } from './agent'
import type { AppErrorDescriptor } from './error'
import type { TerminalRuntimeKind } from './terminal'
import type { WebsiteWindowSessionMode } from './websiteWindow'
import type { LabelColor } from '../../types/labelColor'
import type { PushedBystander } from './workspaceBootstrap'
import type { NodeTargetExpectations } from './nodeTargetMatch'

/** Kinds node.create and node.update accept; the one list every validator reads. */
export const MANAGED_CANVAS_NODE_KINDS = [
  'note',
  'task',
  'website',
  'agent',
  'terminal',
  'document',
  'folder',
] as const

export type ManagedCanvasNodeKind = (typeof MANAGED_CANVAS_NODE_KINDS)[number]

export function isManagedCanvasNodeKind(value: unknown): value is ManagedCanvasNodeKind {
  return (MANAGED_CANVAS_NODE_KINDS as readonly unknown[]).includes(value)
}

/** Kinds a node can have on the canvas: what node get and node list report. */
export const READABLE_CANVAS_NODE_KINDS = [
  ...MANAGED_CANVAS_NODE_KINDS,
  'plugin',
  'image',
  'role',
] as const

export type ReadableCanvasNodeKind = (typeof READABLE_CANVAS_NODE_KINDS)[number]

export type UpdatableCanvasNodeKind = ManagedCanvasNodeKind

export type NodeTaskPriority = 'low' | 'medium' | 'high' | 'urgent'

export type NodeTaskStatus = 'todo' | 'doing' | 'ai_done' | 'done'

export type SpaceLocator =
  | { kind: 'spaceId'; spaceId: string }
  | { kind: 'spaceName'; name: string; projectId?: string | null }
  | { kind: 'workerBranch'; worker: string; branch: string; projectId?: string | null }
  | { kind: 'workerPath'; worker: string; path: string; projectId?: string | null }

export interface SpaceResolutionCandidate {
  spaceId: string
  spaceName: string
  projectId: string
  worker: {
    endpointId: string
    displayName: string
  }
  directoryPath: string
  matchReason: string
  branch?: string | null
}

export interface CanvasNodeFrameDto {
  x: number
  y: number
  width: number
  height: number
}

export interface CompactNodeDataDto {
  linkedAgentNodeId?: string | null
  kind: string
  requirement?: string
  status?: NodeTaskStatus
  priority?: NodeTaskPriority
  tags?: string[]
  url?: string
  pinned?: boolean
  sessionMode?: 'shared' | 'incognito' | 'profile'
  /** Notes: the first non-empty line, at most 80 characters (… when cut); absent on older Workers. */
  preview?: string
  /** Notes: the text length in characters; absent on older Workers. */
  chars?: number
  /** Documents and folders: the absolute path the window shows. */
  path?: string | null
  /** Only from `task list --full`, which reads each task. */
  agentSessions?: TaskAgentSessionDto[]
}

export type TerminalRunState = 'running' | 'exited' | 'unknown'

/** A terminal node's run record: durable end first, then what the Worker observes now. */
export interface TerminalRunDto {
  state: TerminalRunState
  sessionId: string | null
  exitCode: number | null
  /**
   * True when this Worker ended the session on request (terminal stop); exitCode is then the
   * process's own code, or null when it was killed. Not kept across a Worker restart.
   */
  stopped?: true
  startedAt: string | null
  endedAt: string | null
  /** The command the terminal was created with; null for a shell or after a Worker restart. */
  command: string | null
  /** The shell given for that command; absent for the default shell (or after a Worker restart). */
  shell?: string
}

export interface CanvasNodeSummaryDto extends NodeLineageProjection {
  data?: CompactNodeDataDto
  id: string
  kind: ReadableCanvasNodeKind
  title: string
  projectId: string
  spaceId: string | null
  frame: CanvasNodeFrameDto
  status?: string | null
  sessionId?: string | null
  exitCode?: number
  endedAt?: string
  /** Terminal nodes only, from node.list, node.get, node.create and node.update. */
  terminal?: TerminalRunDto
}

export type CanvasNodeDetailDataDto =
  | { kind: 'plugin' | 'image' | 'role'; content: unknown }
  | {
      kind: 'document' | 'folder'
      /** Absolute path of the file (document) or directory (folder). */
      path: string | null
      uri: string | null
      /** Folders: the highest directory the window may browse up to. */
      rootPath?: string | null
    }
  | {
      kind: 'note'
      text: string
    }
  | {
      kind: 'task'
      requirement: string
      status: NodeTaskStatus
      priority: NodeTaskPriority
      tags: string[]
      linkedAgentNodeId: string | null
      /** Agent sessions recorded when a linked agent closed, newest first; never their prompts. */
      agentSessions: TaskAgentSessionDto[]
    }
  | {
      kind: 'website'
      url: string
      pinned: boolean
      sessionMode: WebsiteWindowSessionMode
      profileId: string | null
    }
  | {
      kind: 'agent'
      provider: AgentProviderId | string | null
      prompt: string
      model: string | null
      effectiveModel: string | null
      executionDirectory: string | null
      expectedDirectory: string | null
      taskId: string | null
    }
  | {
      kind: 'terminal'
      profileId: string | null
      runtimeKind: TerminalRuntimeKind | null
      executionDirectory: string | null
      expectedDirectory: string | null
      /** The Worker it runs on (`local`: this one); null when not recorded, absent on older Workers. */
      endpointId?: string | null
    }

export interface TaskAgentSessionDto {
  id: string
  provider: string
  /**
   * The provider's own session id, used to resume; null when never recorded. Agent credentials
   * (session grants) get `resumable` in its place: they may only start new conversations.
   */
  sessionId?: string | null
  resumable?: boolean
  model: string | null
  directory: string
  startedAt: string
  lastRunAt: string
  endedAt: string | null
  exitCode: number | null
  status: string | null
}

export interface CanvasNodeDetailDto extends CanvasNodeSummaryDto {
  data: CanvasNodeDetailDataDto
  /** The node's own label color; absent when it follows its Space. */
  labelColor?: LabelColor | 'none'
}

export interface ListNodesInput {
  spawnedByNodeId?: string | null
  space?: SpaceLocator | null
  projectId?: string | null
  kind?: ReadableCanvasNodeKind | null
}

/** A window of a kind this version does not know: a newer OpenCove saved it. */
export interface UnlistedNodeDto {
  id: string
  kind: string
  title: string
  spaceId: string | null
}

export interface ListNodesResult {
  projectId: string | null
  spaceId: string | null
  /** App state revision the list was read at; absent on older Workers. */
  revision?: number
  nodes: CanvasNodeSummaryDto[]
  /** The windows `nodes` leaves out for their kind; absent without any and with a kind or lineage filter. */
  unlistedNodes?: UnlistedNodeDto[]
}

export interface GetNodeInput {
  nodeId: string
}

export interface GetNodeResult {
  managedClaudeBinding?: ManagedClaudeBindingObservation
  node: CanvasNodeDetailDto
}

export interface CreateNodeInput {
  near?: { nodeId: string; target: 'reference-container' | 'root-canvas' }
  kind: ManagedCanvasNodeKind
  space?: SpaceLocator | null
  projectId?: string | null
  title?: string | null
  frame?: Partial<CanvasNodeFrameDto> | null
  data?: unknown
  /** Accept explicit coordinates that make sibling Spaces overlap. */
  allowOverlap?: boolean
  /**
   * Terminal only: the terminal this one takes the place of, as a restart does. Nothing is started
   * when that terminal is gone, or when another terminal already replaced it and still exists.
   */
  replaces?: string
  /**
   * With `replaces` only: an opaque ID (1–128 characters) the caller picks once per restart. A
   * creation asked again with the same ID, while the old terminal and its replacement both exist,
   * starts nothing and answers with the replacement (`repeated: true`): a caller whose answer was
   * lost learns what its own request did. Another or no ID is refused as `already_replaced`.
   */
  attemptId?: string
}

/** Automatic placement could not avoid a new sibling-Space overlap. */
export type NodeLayoutWarningDto = 'space_overlap' | 'space_covers_node'

/**
 * The side of its `--near` anchor a node landed on: directly beside (`right`, `below`, `left`,
 * `above`) or, when every side was taken, diagonal (`below-right`, …).
 */
export type NodeNearSide =
  | 'right'
  | 'below'
  | 'left'
  | 'above'
  | 'below-right'
  | 'below-left'
  | 'above-right'
  | 'above-left'

/** The same shape `space create --near` reports as `placement`. */
export interface NodeNearPlacement {
  near: { id: string; kind: 'node'; name: string }
  side: NodeNearSide
  /** Canvas units between the node and its anchor (the placement gap when directly beside). */
  distance: number
}

export interface CreateNodeResult {
  revision: number
  projectId: string
  spaceId: string | null
  node: CanvasNodeDetailDto
  /** Spaces and loose nodes pushed aside to make room (empty when nothing moved). */
  pushed?: PushedBystander[]
  /** Present with `near`: where the node landed relative to its anchor. */
  placement?: NodeNearPlacement
  warnings?: NodeLayoutWarningDto[]
  /**
   * The same `attemptId` was asked again: nothing was started now, `node` is the terminal the
   * earlier request of that attempt started (no placement, nothing pushed).
   */
  repeated?: true
}

/**
 * `NodeTargetExpectations`: checked on the snapshot the update writes on (each attempt); a node
 * that no longer matches is refused (`node.unsupported_operation`) and nothing is changed.
 */
export interface UpdateNodeInput extends NodeTargetExpectations {
  kind: UpdatableCanvasNodeKind
  nodeId: string
  title?: string | null
  frame?: Partial<CanvasNodeFrameDto> | null
  data?: unknown
  /** `null` follows the Space color; `'none'` shows no color. */
  labelColorOverride?: LabelColor | 'none' | null
  allowOverlap?: boolean
  /** Plan and guard the update, report it, write nothing. */
  dryRun?: boolean
}

export interface UpdateNodeResult {
  /** False when the stored node already had every requested value: nothing was written. */
  changed: boolean
  /** A dry run: `changed` and `node` are what the write would produce; nothing was written. */
  dryRun?: true
  revision: number
  node: CanvasNodeDetailDto
  /**
   * What the write replaced: only the fields it changed, with their values before the write
   * (absent when nothing changed, and from older Workers). It states what was replaced, not a
   * guaranteed restore: see `titleWasAutomatic`, and an empty title cannot be written back.
   */
  previous?: UpdateNodePreviousDto
  warnings?: NodeLayoutWarningDto[]
}

/** The changed fields of a node before an update, in the node's own (node get) vocabulary. */
export interface UpdateNodePreviousDto {
  title?: string
  /**
   * The replaced title was automatic (not pinned) and this write pinned the new one; writing the
   * old title back pins it too, so automatic titles do not come back.
   */
  titleWasAutomatic?: true
  frame?: CanvasNodeFrameDto
  /** `null`: the node followed its Space's color. */
  labelColor?: LabelColor | 'none' | null
  /** The changed `data` fields of the kind (never `kind` itself). */
  data?: Record<string, unknown>
}

export type MoveNodesDestination = { kind: 'space'; spaceId: string } | { kind: 'root' }

export type MoveNodesPlacement =
  | { kind: 'near'; nodeId: string }
  | { kind: 'at'; x: number; y: number }

/**
 * `NodeTargetExpectations`: every target must still match in the snapshot the move plans on,
 * re-checked on every replay; one that does not refuses the whole move
 * (`node.unsupported_operation`, `details.reason: "unexpected_kind" | "unexpected_space" |
 * "unexpected_state" | "unexpected_title"`). Nothing is moved.
 */
export interface MoveNodesInput extends NodeTargetExpectations {
  nodeIds: string[]
  /** Omitted only with near placement: the reference's own container. */
  to?: MoveNodesDestination
  placement?: MoveNodesPlacement
  allowOverlap?: boolean
  dryRun?: boolean
}

export interface MovedNodeDto {
  id: string
  kind: ReadableCanvasNodeKind
  title: string
  fromSpaceId: string | null
  spaceId: string | null
  frame: CanvasNodeFrameDto
  changed: boolean
}

export interface MoveNodesResult {
  changed: boolean
  dryRun: boolean
  revision: number
  projectId: string
  spaceId: string | null
  nodes: MovedNodeDto[]
  /** Spaces whose boundary the move grows (or, in a dry run, would grow). */
  spaces: MovedSpaceDto[]
  /** Spaces and loose nodes pushed aside to make room (empty when nothing moved). */
  pushed: PushedBystander[]
  warnings: NodeLayoutWarningDto[]
}

export interface MovedSpaceDto {
  id: string
  name: string
  from: CanvasNodeFrameDto | null
  to: CanvasNodeFrameDto | null
}

/**
 * `NodeTargetExpectations`: every target must still match in the snapshot the delete plans and
 * writes on, so a node changed after the caller selected it is never removed. A target that does
 * not fails (`node.unsupported_operation`, `reason: "unexpected_kind" | "unexpected_space" |
 * "unexpected_state" | "unexpected_title"`): the single-node form changes nothing, the
 * several-node form reports a failed row and removes the other targets.
 */
export interface DeleteNodeInput extends NodeTargetExpectations {
  /** One node (the original form). */
  nodeId?: string
  /** 1–50 nodes removed in one write. */
  nodeIds?: string[]
  /** Report what would be removed and write nothing. */
  dryRun?: true
  /** Allow the set to contain the caller's own node. */
  includingSelf?: true
}

/** What a delete removes (or would remove, in a dry run). */
export interface DeleteNodeTargetDto {
  id: string
  kind: ReadableCanvasNodeKind
  title: string
  projectId: string
  spaceId: string | null
  /** Where the node stood (older Workers omit it). */
  frame?: CanvasNodeFrameDto
  /** Present only when the node overrode its Space's label color, as node get shows it. */
  labelColor?: LabelColor | 'none'
  /** The node hosts a live agent or terminal session. */
  runningSession: boolean
  /** The task an agent is linked to, or the agent a task is linked to. */
  linkedTaskId: string | null
  /** The linked task's status before the removal (older Workers omit it). */
  linkedTaskStatus?: NodeTaskStatus | null
  linkedAgentNodeId: string | null
  /**
   * The removed content, as node get shows it, for kinds whose content lives in the node (note,
   * task, website, document, folder); absent for sessions and from older Workers.
   */
  data?: CanvasNodeDetailDataDto
}

export interface DeleteNodeTargetResult {
  target: string
  ok: boolean
  changed: boolean
  node?: DeleteNodeTargetDto
  runtimeCleanup?: { attempted: boolean; ok: boolean }
  /** What happened to the node's session: none was running, it was stopped, or stopping failed. */
  session?: 'stopped' | 'none' | 'stop_failed'
  error?: { code: string; message: string; reason?: string }
}

export interface DeleteNodeResult {
  /** Bulk counts: removed nodes and failed targets. */
  changed: number
  failed: number
  dryRun: boolean
  /** The set contains the caller's own node: a real run needs includingSelf. */
  requiresIncludingSelf: boolean
  revision: number
  results: DeleteNodeTargetResult[]
  warnings: string[]
  /** Single-target fields, kept for the original one-node form. */
  projectId?: string
  spaceId?: string | null
  nodeId?: string
  runtimeCleanup?: {
    attempted: boolean
    ok: boolean
  }
  session?: 'stopped' | 'none' | 'stop_failed'
}

export type CanvasFocusTargetInput =
  | { kind: 'node'; nodeId: string }
  | { kind: 'space'; locator: SpaceLocator }

export type CanvasFocusEventTarget =
  | { kind: 'node'; nodeId: string; spaceId: string | null }
  | { kind: 'space'; spaceId: string }

export interface CanvasFocusInput {
  target: CanvasFocusTargetInput
}

export interface CanvasFocusResult {
  projectId: string
  target: CanvasFocusEventTarget
  deliveredClientCount: number
  delivered: boolean
}

export interface CreateNodeCliResult {
  node: CreateNodeResult
  focus: CanvasFocusResult | null
  focusError?: AppErrorDescriptor | null
}
