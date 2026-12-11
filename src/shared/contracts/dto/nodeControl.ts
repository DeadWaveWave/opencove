import type { ManagedClaudeBindingObservation } from '../managedClaudeLaunch'
import type { NodeLineageProjection } from './nodeLineage'
import type { AgentProviderId } from './agent'
import type { AppErrorDescriptor } from './error'
import type { TerminalRuntimeKind } from './terminal'
import type { WebsiteWindowSessionMode } from './websiteWindow'
import type { LabelColor } from '../../types/labelColor'

export type ManagedCanvasNodeKind = 'note' | 'task' | 'website' | 'agent' | 'terminal'

export type ReadableCanvasNodeKind =
  | ManagedCanvasNodeKind
  | 'plugin'
  | 'document'
  | 'folder'
  | 'image'
  | 'role'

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
}

export type TerminalRunState = 'running' | 'exited' | 'unknown'

/** A terminal node's run record: durable end first, then what the Worker observes now. */
export interface TerminalRunDto {
  state: TerminalRunState
  sessionId: string | null
  exitCode: number | null
  startedAt: string | null
  endedAt: string | null
  /** The command the terminal was created with; null for a shell or after a Worker restart. */
  command: string | null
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
  | { kind: 'plugin' | 'document' | 'folder' | 'image' | 'role'; content: unknown }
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

export interface ListNodesResult {
  projectId: string | null
  spaceId: string | null
  nodes: CanvasNodeSummaryDto[]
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
}

/** Automatic placement could not avoid a new sibling-Space overlap. */
export type NodeLayoutWarningDto = 'space_overlap'

export interface CreateNodeResult {
  revision: number
  projectId: string
  spaceId: string | null
  node: CanvasNodeDetailDto
  warnings?: NodeLayoutWarningDto[]
}

export interface UpdateNodeInput {
  kind: UpdatableCanvasNodeKind
  nodeId: string
  title?: string | null
  frame?: Partial<CanvasNodeFrameDto> | null
  data?: unknown
  /** `null` follows the Space color; `'none'` shows no color. */
  labelColorOverride?: LabelColor | 'none' | null
  allowOverlap?: boolean
}

export interface UpdateNodeResult {
  revision: number
  node: CanvasNodeDetailDto
  warnings?: NodeLayoutWarningDto[]
}

export type MoveNodesDestination = { kind: 'space'; spaceId: string } | { kind: 'root' }

export type MoveNodesPlacement =
  | { kind: 'near'; nodeId: string }
  | { kind: 'at'; x: number; y: number }

export interface MoveNodesInput {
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
  warnings: NodeLayoutWarningDto[]
}

export interface DeleteNodeInput {
  nodeId: string
}

export interface DeleteNodeResult {
  revision: number
  projectId: string
  spaceId: string | null
  nodeId: string
  runtimeCleanup: {
    attempted: boolean
    ok: boolean
  }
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
