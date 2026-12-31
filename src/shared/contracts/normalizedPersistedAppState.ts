import type {
  PersistedAgentRuntimeStatus,
  PersistedAppStateContract,
  PersistedNodeContract,
  PersistedNodePayload,
  PersistedSpaceArchiveAgentSnapshot,
  PersistedSpaceArchiveGitSnapshot,
  PersistedSpaceArchiveNoteSnapshot,
  PersistedSpaceArchivePluginSnapshot,
  PersistedSpaceArchiveRecord,
  PersistedSpaceArchiveSpaceSnapshot,
  PersistedSpaceArchiveTaskSnapshot,
  PersistedSpaceArchiveTerminalSnapshot,
  PersistedSpaceContract,
  PersistedSpaceRect,
  PersistedViewport,
  PersistedWorkspaceContract,
} from './persistedAppState'
import type { GitHubPullRequestSummary } from './dto'
import type { LabelColor } from '../types/labelColor'

/**
 * Every field present, except the ones named. The normalizers in `src/shared/sync/durable*.ts` return
 * this, so a field added to a durable contract does not compile until its default is decided there.
 */
export type Complete<T, Optional extends keyof T = never> = {
  [Key in Exclude<keyof T, Optional>]-?: Exclude<T[Key], undefined>
} & Pick<T, Optional>

export type NormalizedPersistedNodeContract = Omit<
  PersistedNodeContract,
  'agent' | 'endedAt' | 'exitCode' | 'lastError' | 'scrollback' | 'startedAt' | 'status' | 'task'
> & {
  status: PersistedAgentRuntimeStatus | null
  startedAt: string | null
  endedAt: string | null
  exitCode: number | null
  lastError: string | null
  scrollback: string | null
  agent: Exclude<PersistedNodeContract['agent'], undefined> | null
  task: PersistedNodePayload | null
}

export type NormalizedPersistedSpaceContract = Omit<
  PersistedSpaceContract,
  'directoryPath' | 'labelColor' | 'nodeIds' | 'rect' | 'targetMountId'
> & {
  directoryPath: string
  targetMountId: string | null
  labelColor: LabelColor | null
  nodeIds: string[]
  rect: PersistedSpaceRect | null
}

export type NormalizedPersistedSpaceArchiveSpaceSnapshot =
  Complete<PersistedSpaceArchiveSpaceSnapshot>
export type NormalizedPersistedSpaceArchiveGitSnapshot = Complete<
  Omit<PersistedSpaceArchiveGitSnapshot, 'pullRequest'>
> & { pullRequest: GitHubPullRequestSummary | null }
export type NormalizedPersistedSpaceArchiveTerminalSnapshot =
  Complete<PersistedSpaceArchiveTerminalSnapshot>
export type NormalizedPersistedSpaceArchiveAgentSnapshot = Complete<
  PersistedSpaceArchiveAgentSnapshot,
  'resumeSessionIdVerified'
>
export type NormalizedPersistedSpaceArchiveTaskSnapshot =
  Complete<PersistedSpaceArchiveTaskSnapshot>
export type NormalizedPersistedSpaceArchiveNoteSnapshot =
  Complete<PersistedSpaceArchiveNoteSnapshot>
export type NormalizedPersistedSpaceArchivePluginSnapshot =
  Complete<PersistedSpaceArchivePluginSnapshot>

export type NormalizedPersistedSpaceArchiveNodeSnapshot =
  | NormalizedPersistedSpaceArchiveTerminalSnapshot
  | NormalizedPersistedSpaceArchiveAgentSnapshot
  | NormalizedPersistedSpaceArchiveTaskSnapshot
  | NormalizedPersistedSpaceArchiveNoteSnapshot
  | NormalizedPersistedSpaceArchivePluginSnapshot

export type NormalizedPersistedSpaceArchiveRecord = Complete<
  Omit<PersistedSpaceArchiveRecord, 'git' | 'nodes' | 'space' | 'spaces'>
> & {
  git: NormalizedPersistedSpaceArchiveGitSnapshot | null
  space: Complete<PersistedSpaceArchiveRecord['space']>
  /** Absent for an archive of a single Space. */
  spaces?: NormalizedPersistedSpaceArchiveSpaceSnapshot[]
  nodes: NormalizedPersistedSpaceArchiveNodeSnapshot[]
}

export type NormalizedPersistedWorkspaceContract = Omit<
  PersistedWorkspaceContract,
  | 'activeSpaceId'
  | 'isMinimapVisible'
  | 'nodes'
  | 'spaceArchiveRecords'
  | 'spaces'
  | 'viewport'
  | 'worktreesRoot'
> & {
  worktreesRoot: string
  nodes: NormalizedPersistedNodeContract[]
  viewport: PersistedViewport
  isMinimapVisible: boolean
  spaces: NormalizedPersistedSpaceContract[]
  activeSpaceId: string | null
  spaceArchiveRecords: NormalizedPersistedSpaceArchiveRecord[]
}

export type NormalizedPersistedAppStateContract<TSettings extends object> = Omit<
  PersistedAppStateContract<TSettings>,
  'workspaces'
> & {
  workspaces: NormalizedPersistedWorkspaceContract[]
}
