import type { AppErrorDescriptor, PersistWriteResult } from '../../../../shared/contracts/dto'
import { createAppError } from '../../../../shared/errors/appError'
import type { LabelColor, NodeLabelColorOverride } from '../../../../shared/types/labelColor'
import type { NodeWorkerBinding } from '../../../../shared/types/nodeWorkerBinding'

export type NodeControlNode = {
  id: string
  sessionId: string | null
  title: string
  titlePinnedByUser?: boolean
  titleIsLiteral?: boolean
  position: { x: number; y: number }
  width: number
  height: number
  kind: string
  profileId?: string | null
  runtimeKind?: string | null
  terminalGeometry?: { cols: number; rows: number } | null
  workerBinding?: NodeWorkerBinding | null
  terminalProviderHint?: string | null
  labelColorOverride: NodeLabelColorOverride
  status: string | null
  startedAt: string | null
  endedAt: string | null
  exitCode: number | null
  lastError: string | null
  executionDirectory?: string | null
  expectedDirectory?: string | null
  agent: unknown | null
  task: unknown | null
  scrollback: string | null
}

export type NodeControlSpace = {
  id: string
  name: string
  directoryPath: string
  targetMountId: string | null
  parentSpaceId?: string | null
  labelColor: LabelColor | null
  nodeIds: string[]
  rect: { x: number; y: number; width: number; height: number } | null
}

export type NodeControlWorkspace = {
  id: string
  name: string
  path: string
  worktreesRoot: string
  pullRequestBaseBranchOptions: string[]
  environmentVariables: Record<string, string>
  spaceArchiveRecords: unknown[]
  viewport: { x: number; y: number; zoom: number }
  isMinimapVisible: boolean
  spaces: NodeControlSpace[]
  activeSpaceId: string | null
  nodes: NodeControlNode[]
  collapsedNodeIds?: string[]
}

export type NodeControlAppState = {
  formatVersion: number
  activeWorkspaceId: string | null
  workspaces: NodeControlWorkspace[]
  settings: unknown
}

/** Worker runtime view of a terminal's session; absent outside the Worker (tests, plugins). */
export type NodeControlTerminalRunObserver = (
  nodeId: string,
  sessionId: string,
) => {
  session: import('../../../terminal/domain').TerminalSessionObservation
  command: string | null
  /** The shell the command was given (absent: the default shell). */
  shell?: string | null
}

/** Worker runtime view of an Agent session's live state; absent outside the Worker. */
export type NodeControlAgentRunObserver = (sessionId: string) => { state: string } | null

export interface NodeControlAppStateStore {
  observeTerminalRun?: NodeControlTerminalRunObserver
  observeAgentRunState?: NodeControlAgentRunObserver
  isRuntimeReferenced?: (id: string) => boolean
  isManagedNode?: (id: string) => boolean
  nodeLineage?: import('../nodeLineage/NodeLineageRepository').NodeLineageRepository
  commitCreatedNodeState?: (
    state: NodeControlAppState,
    options: {
      expectedRevision: number
      lineage: import('../../domain/nodeLineage').NodeLineageRecord
    },
  ) => Promise<PersistWriteResult>
  readAppState: () => Promise<NodeControlAppState | null>
  isAppStateRevisionCurrent?: (revision: number) => boolean
  readAppStateRevision: () => Promise<number>
  writeAppState: (
    state: NodeControlAppState,
    options?: { expectedRevision?: number; allowEmptyWorkspaceOverwrite?: boolean },
  ) => Promise<PersistWriteResult>
}

export function requireNodeControlState(state: NodeControlAppState | null): NodeControlAppState {
  if (!state) {
    throw createAppError('persistence.invalid_state', {
      debugMessage: 'Missing persisted app state.',
    })
  }

  return state
}

/** Retry only a known rejected snapshot; unrelated or unknown write failures are not replayed. */
export function isNodeControlRevisionConflict(error: AppErrorDescriptor): boolean {
  return (
    error.code === 'persistence.invalid_state' &&
    /^App state revision conflict(?:\s|\(|$)/.test(error.debugMessage ?? '')
  )
}

export async function persistNodeControlState(
  store: NodeControlAppStateStore,
  state: NodeControlAppState,
  expectedRevision: number,
): Promise<number> {
  const result = await store.writeAppState(state, { expectedRevision })
  if (!result.ok) {
    throw createAppError(result.error)
  }

  return result.revision ?? (await store.readAppStateRevision())
}

export function replaceNodeControlWorkspace(
  state: NodeControlAppState,
  workspace: NodeControlWorkspace,
): NodeControlAppState {
  return {
    ...state,
    workspaces: state.workspaces.map(candidate =>
      candidate.id === workspace.id ? workspace : candidate,
    ),
  }
}
