import type {
  ManagedClaudeLaunchIntent,
  ManagedClaudeLifecycleReceipt,
  ManagedClaudeBindingObservation,
} from '../managedClaudeLaunch'
import type { AgentProviderId } from './agent'
import type { AppErrorDescriptor } from './error'
import type { PersistedWorkspaceNodeKind } from '../persistedAppState'
import type { TerminalPtyGeometry, TerminalRuntimeKind } from './terminal'
import type { PresentationSnapshotTerminalResult } from './terminal'
import type { WorkerEndpointKindDto } from './topology'
import type { GitWorktreeInfo, RemoveGitWorktreeResult } from './worktree'
import type { SpaceBoundary } from '../../types/spaceBoundary'
import type { NodeWorkerBinding } from '../../types/nodeWorkerBinding'
import type { RuntimeBuildIdentity } from '../runtimeBuild'
import type { PushedBystander } from './workspaceBootstrap'

export interface ControlSurfacePingResult {
  ok: true
  now: string
  pid: number
}

export interface ControlSurfaceHomeDirectoryResult {
  ok: true
  now: string
  pid: number
  platform: string
  homeDirectory: string
  /** Runtime host identity for OSC 7 provenance; absent on older Workers. */
  hostname?: string
}

export interface ControlSurfaceCapabilitiesResult {
  runtimeBuild?: RuntimeBuildIdentity | null
  deploymentId?: string | null
  instanceId?: string
  runtimeReady?: boolean
  ok: true
  now: string
  pid: number
  protocolVersion: number
  appVersion: string | null
  features: {
    // @compat feature-marks-for-older-clients
    agentExitObservationV1?: boolean
    // @compat feature-marks-for-older-clients
    terminalGeometryObservationV1?: boolean
    terminalScrollbackCheckpointV1?: boolean
    agentHistoryAfterCloseV1?: boolean
    // @compat feature-marks-for-older-clients
    managedClaudeResumeBindingV1?: boolean
    // @compat feature-marks-for-older-clients
    managedClaudeResumeBindingDeliveryV1?: boolean
    // @compat feature-marks-for-older-clients
    managedClaudeResumeBindingWritesEnabled?: boolean
    eventStreamV1?: boolean
    nodeLineageV1?: boolean
    nodeNearPlacementV1?: boolean
    boundedAgentSpawningV1?: boolean
    operationRegistry?: boolean
    // @compat feature-marks-for-older-clients
    controlSurfaceInputsV2?: boolean
    /** Input fields added to existing operations after 0.7.0 are accepted. */
    controlSurfaceInputsV3?: boolean
    webShell: boolean
    sync: {
      state: boolean
      events: boolean
    }
    sessionStreaming: {
      enabled: boolean
      ptyProtocolVersion: number
      replayWindowMaxBytes: number
      roles: {
        viewer: boolean
        controller: boolean
      }
      webAuth: {
        ticketToCookie: boolean
        cookieSession: boolean
      }
    }
  }
}

// Role and plugin windows are not exposed to the Control Surface; they are reported as unknown.
export type CanvasNodeKind = Exclude<PersistedWorkspaceNodeKind, 'role' | 'plugin'> | 'unknown'

export interface CanvasNodeSummary {
  data?: import('./nodeControl').CompactNodeDataDto
  id: string
  kind: CanvasNodeKind
  title: string
  status?: string | null
}

export interface WorkerEndpointRefDto {
  endpointId: string
  kind: WorkerEndpointKindDto
}

export interface MountTargetDto {
  scheme: 'file'
  rootPath: string
  rootUri: string
}

export interface ExecutionScopeDto {
  rootPath: string
  rootUri: string
}

export interface ExecutionContextDto {
  projectId: string | null
  spaceId: string | null
  mountId: string | null
  targetId: string | null
  endpoint: WorkerEndpointRefDto
  target: MountTargetDto
  scope: ExecutionScopeDto
  workingDirectory: string
}

export interface ListProjectsResult {
  /**
   * Which project a window shows is client-local view state; the shared record holds a
   * placeholder, so a current Worker omits this. Older Workers sent that placeholder.
   */
  activeProjectId?: string | null
  projects: Array<{
    id: string
    name: string
    path: string
    worktreesRoot: string
    activeSpaceId: string | null
  }>
}

export interface ListSpacesResult {
  projectId: string | null
  activeSpaceId: string | null
  spaces: Array<{
    id: string
    name: string
    directoryPath: string
    targetMountId: string | null
    parentSpaceId: string | null
    /** Canvas geometry; absent on older Workers, null if no frame is saved. */
    rect?: { x: number; y: number; width: number; height: number } | null
    boundary: SpaceBoundary
    sortOrder: number
    nodeIds: string[]
    nodes: CanvasNodeSummary[]
  }>
}

/** One space archive record as the app's archive window lists it. */
export interface SpaceArchiveSummary {
  id: string
  /** The archived Space's ID; it no longer exists on the canvas. */
  spaceId: string
  name: string
  archivedAt: string
  /** Nodes saved in the record. */
  nodes: number
  /**
   * Windows the archive closed without saving them (website, image, document, folder, role), so
   * `nodes + closed` is what `space archive` listed; null for a record that does not say.
   */
  closed: number | null
  branch: string | null
  pullRequest: number | null
}

export interface ListSpaceArchivesResult {
  projectId: string
  records: SpaceArchiveSummary[]
}

export interface GetSpaceInput {
  spaceId: string
}

export interface GetSpaceResult {
  projectId: string
  activeSpaceId: string | null
  space: {
    id: string
    name: string
    directoryPath: string
    targetMountId: string | null
    parentSpaceId: string | null
    /** Canvas geometry; absent on older Workers, null if no frame is saved. */
    rect?: { x: number; y: number; width: number; height: number } | null
    boundary: SpaceBoundary
    sortOrder: number
    nodeIds: string[]
    nodes: CanvasNodeSummary[]
    /** Direct child Spaces (`nodeIds` lists direct members only); absent on older Workers. */
    childSpaces?: Array<{ id: string; name: string }>
  }
}

export interface CreateChildSpaceInput {
  projectId?: string | null
  parentSpaceId: string
  name?: string | null
  initialNodeIds?: string[] | null
  rect?: { x: number; y: number; width: number; height: number } | null
  anchor?: { x: number; y: number } | null
  /** Validate and report the child Space; write nothing. */
  dryRun?: boolean
}

export interface CreateChildSpaceResult {
  projectId: string
  activeSpaceId: string | null
  childSpace: {
    id: string
    name: string
    directoryPath: string
    targetMountId: string | null
    parentSpaceId: string | null
    boundary: SpaceBoundary
    sortOrder: number
    nodeIds: string[]
    nodes: CanvasNodeSummary[]
    rect: { x: number; y: number; width: number; height: number } | null
  }
  movedNodeIds: string[]
  /** Nodes and Spaces pushed out of the child's way (inside the parent, or by its growth). */
  pushed?: PushedBystander[]
  /** The parent and ancestors that grew along with the child. */
  ancestorsGrown?: SpaceGrownRow[]
  /** True when nothing was written. */
  dryRun?: boolean
}

/** An ancestor that grew along with a Space, with its boundary before and after. */
export interface SpaceGrownRow {
  id: string
  name: string
  from: { x: number; y: number; width: number; height: number }
  to: { x: number; y: number; width: number; height: number }
}

export interface ListWorktreesResult {
  projectId: string | null
  repoPath: string | null
  worktreesRoot: string | null
  worktrees: GitWorktreeInfo[]
}

export interface CreateWorktreeInput {
  spaceId: string
  /** Name of the new branch. Not combined with `branch`. */
  name?: string | null
  /** Branch or ref the new branch starts at; defaults to HEAD. Not combined with `branch`. */
  base?: string | null
  /** Check out this existing branch instead of creating a new one. */
  branch?: string | null
  /** Leave the Space's name alone instead of naming it after the branch. */
  keepSpaceName?: boolean | null
}

export interface CreateWorktreeResult {
  projectId: string
  activeSpaceId: string | null
  spaceId: string
  worktree: GitWorktreeInfo
  spaceDirectoryPath: string
  /** The Space's name afterwards: the branch name, as the app names a Space it gives a worktree,
   * or its own name with keepSpaceName. */
  spaceName: string
  /** Whether the Space's name changed. */
  spaceRenamed: boolean
  previousSpaceName: string
}

export interface ArchiveWorktreeInput {
  spaceId: string
  force?: boolean | null
  deleteBranch?: boolean | null
}

export interface ArchiveWorktreeResult {
  projectId: string
  activeSpaceId: string | null
  spaceId: string
  removed: RemoveGitWorktreeResult | null
  spaceDirectoryPath: string
}

export interface LaunchAgentSessionInput {
  intent?: ManagedClaudeLaunchIntent
  canvasNodeId?: string
  workspaceId?: string
  spaceId?: string | null
  cwd?: string | null
  prompt: string
  provider?: AgentProviderId | null
  mode?: 'new' | 'resume' | null
  model?: string | null
  resumeSessionId?: string | null
  env?: Record<string, string> | null
  executablePathOverride?: string | null
  agentFullAccess?: boolean | null
  codexReuseRunningAppServer?: boolean | null
  cols?: number | null
  rows?: number | null
}

export interface LaunchAgentSessionInMountInput {
  intent?: ManagedClaudeLaunchIntent
  canvasNodeId?: string
  workspaceId?: string
  spaceId?: string
  mountId: string
  cwdUri?: string | null
  prompt: string
  provider?: AgentProviderId | null
  mode?: 'new' | 'resume' | null
  model?: string | null
  resumeSessionId?: string | null
  env?: Record<string, string> | null
  executablePathOverride?: string | null
  agentFullAccess?: boolean | null
  codexReuseRunningAppServer?: boolean | null
  cols?: number | null
  rows?: number | null
}

export interface LaunchAgentSessionResult {
  managedClaudeLifecycle?: ManagedClaudeLifecycleReceipt
  managedClaudeBinding?: ManagedClaudeBindingObservation
  sessionId: string
  provider: AgentProviderId
  startedAt: string
  executionContext: ExecutionContextDto
  profileId: string | null
  runtimeKind: TerminalRuntimeKind | null
  resumeSessionId: string | null
  effectiveModel: string | null
  command: string
  args: string[]
}

export type GetSessionInput = import('../controlSurface/operations/sessionAddress').SessionAddress

export interface AttachAgentStateWatcherInput {
  sessionId: string
  provider: AgentProviderId
  cwd: string
  launchMode: 'new' | 'resume'
  resumeSessionId: string | null
  startedAtMs: number
}

export interface GetSessionResult {
  sessionId: string
  provider: AgentProviderId
  startedAt: string
  cwd: string
  prompt: string
  model: string | null
  effectiveModel: string | null
  executionContext: ExecutionContextDto
  resumeSessionId: string | null
  command: string
  args: string[]
}

export type GetSessionFinalMessageInput = GetSessionInput

export interface GetSessionFinalMessageResult {
  sessionId: string
  provider: AgentProviderId
  startedAt: string | null
  cwd: string
  resumeSessionId: string | null
  message: string | null
}

export interface IssueWebSessionTicketInput {
  redirectPath?: string | null
}

export interface IssueWebSessionTicketResult {
  ticket: string
  expiresAt: string
}

export type ControlSurfaceSessionKind = 'agent' | 'terminal'

export interface ListSessionsResult {
  sessions: Array<{
    sessionId: string
    kind: ControlSurfaceSessionKind
    startedAt: string
    cwd: string
    command: string
    args: string[]
    status: 'running' | 'exited'
    exitCode: number | null
    seq: number
    earliestSeq: number
    controller: {
      clientId: string
      kind: 'web' | 'desktop' | 'cli' | 'unknown'
    } | null
  }>
}

export interface GetSessionSnapshotInput {
  sessionId: string
}

export interface GetSessionSnapshotResult {
  sessionId: string
  fromSeq: number
  toSeq: number
  scrollback: string
  truncated: boolean
}

export interface GetSessionPresentationSnapshotInput {
  sessionId: string
}

export interface GetSessionPresentationSnapshotResult extends PresentationSnapshotTerminalResult {}

export interface PrepareOrReviveSessionInput {
  workspaceId: string
  nodeIds?: string[] | null
  /** A person asks again for a window whose start got no answer (`session_unconfirmed`). */
  startAgain?: boolean
}

export interface PreparedRuntimeAgentResult {
  provider: AgentProviderId
  prompt: string
  model: string | null
  effectiveModel: string | null
  launchMode: 'new' | 'resume'
  resumeSessionId: string | null
  resumeSessionIdVerified: boolean
  executionDirectory: string
  expectedDirectory: string | null
  directoryMode: 'workspace' | 'custom'
  customDirectory: string | null
  shouldCreateDirectory: boolean
  taskId: string | null
  /** Launch-time override; absent means follow the current Settings value. */
  agentFullAccess?: boolean
}

/**
 * Why a runtime node (agent or terminal) could not be started on preparation, as a state the window
 * can present and act on. `approved_path_required`: the folder it starts in is not an approved
 * workspace root yet (#427); it starts after the folder is approved. `space_outside_worker_mount`: the
 * Space is bound to a Worker whose mount does not hold the Space's folder; the Worker may be fine, so
 * there is nothing to retry or reconnect, and no Worker binding is written for the node.
 * `directory_outside_worker_mount`: the same for the folder of a window outside every Space.
 * `session_unconfirmed`: the request to start it (or, on a reload, to end the old session) got no
 * answer, so it may run: nothing starts in its place, and only a person starts it again.
 */
export type AgentRecoveryIssue =
  | 'codex_writer_locked'
  | 'remote_worker_unavailable'
  | 'space_outside_worker_mount'
  | 'directory_outside_worker_mount'
  | 'approved_path_required'
  | 'session_unconfirmed'

export interface PreparedRuntimeNodeResult {
  managedClaudeBinding?: ManagedClaudeBindingObservation
  managedClaudeLifecycle?: ManagedClaudeLifecycleReceipt
  nodeId: string
  kind: 'terminal' | 'agent'
  recoveryState: 'live' | 'revived' | 'restarted' | 'fallback_terminal'
  sessionId: string
  isLiveSessionReattach: boolean
  title: string
  profileId: string | null
  runtimeKind: 'windows' | 'wsl' | 'posix' | null
  status: string | null
  startedAt: string | null
  endedAt: string | null
  exitCode: number | null
  lastError: string | null
  /** The refusal that `lastError` tells in English, for a window that translates it. */
  refusal?: AppErrorDescriptor
  recoveryIssue?: AgentRecoveryIssue | null
  scrollback: string | null
  executionDirectory: string | null
  expectedDirectory: string | null
  terminalGeometry: TerminalPtyGeometry | null
  workerBinding?: NodeWorkerBinding | null
  agent: PreparedRuntimeAgentResult | null
}

export interface PrepareOrReviveSessionResult {
  workspaceId: string
  nodes: PreparedRuntimeNodeResult[]
}

export type ControlSurfaceTerminalRuntime = 'shell' | 'node'

export interface SpawnTerminalSessionInput {
  canvasNodeId?: string
  workspaceId?: string
  spaceId: string
  runtime?: ControlSurfaceTerminalRuntime | null
  command?: string | null
  args?: string[] | null
  cols?: number | null
  rows?: number | null
}

export interface SpawnTerminalSessionResult {
  sessionId: string
  startedAt: string
  cwd: string
  command: string
  args: string[]
  executionContext: ExecutionContextDto
}

/** Node lookup does not invent launch-only metadata absent after restart. */
export type GetNodeSessionResult = Omit<
  GetSessionResult,
  'provider' | 'startedAt' | 'prompt' | 'command' | 'args'
> & {
  nodeId: string
  provider: AgentProviderId | null
  startedAt: string | null
  prompt: string | null
  command: string | null
  args: string[] | null
}
