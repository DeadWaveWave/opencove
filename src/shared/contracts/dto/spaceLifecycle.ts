import type { SpaceUpdateFrame } from './spaceUpdate'

export type SpaceMoveDestination = { kind: 'space'; spaceId: string } | { kind: 'root' }
export type SpaceMoveReference =
  | { kind: 'space'; spaceId: string }
  | { kind: 'node'; nodeId: string }

export interface MoveSpaceInput {
  spaceId: string
  /** Explicit top-left corner of the moved Space. */
  position?: { x: number; y: number }
  /** Relative offset applied to the Space and everything in it. */
  by?: { dx: number; dy: number }
  /** Place the Space next to another Space or node. */
  near?: SpaceMoveReference
  /** New parent: a Space nests the target, `root` un-nests it. */
  to?: SpaceMoveDestination
  allowOverlap?: boolean
  dryRun?: boolean
}

export interface MoveSpaceResult {
  changed: boolean
  revision: number
  dryRun: boolean
  id: string
  name: string
  projectId: string
  parentSpaceId: string | null
  previousParentSpaceId: string | null
  rect: SpaceUpdateFrame
  previousRect: SpaceUpdateFrame
  delta: { dx: number; dy: number }
  /** The target and every descendant Space, all translated by `delta`. */
  movedSpaceIds: string[]
  /** Member nodes of the moved Spaces, all translated by `delta`; membership is unchanged. */
  movedNodeIds: string[]
  /** Ancestor Spaces whose boundary grew to contain the moved Space. */
  resizedSpaceIds: string[]
  warnings: string[]
}

export interface ArchiveSpaceInput {
  spaceId: string
  dryRun?: boolean
  deleteWorktree?: boolean
  deleteBranch?: boolean
  discardUncommitted?: boolean
  includingSelf?: boolean
}

export interface ArchiveSpaceNodeSummary {
  id: string
  kind: string
  title: string
  spaceId: string
  /**
   * Saved in the archive record the app's archive window shows; false for a window closed
   * without a snapshot (website, image, document, folder, role). Older Workers omit it.
   */
  saved?: boolean
}

export interface ArchiveSpaceSessionSummary {
  nodeId: string
  sessionId: string
  kind: string
  /** True for a session OpenCove manages for a Claude agent: it is not stopped. */
  kept?: boolean
  /** Why it is kept; set with `kept`. */
  keptReason?: 'managed_claude_session'
  /** After a real archive: whether the session was running and was stopped. */
  session?: 'stopped' | 'none' | 'stop_failed'
}

export interface ArchiveSpaceWorktreeSummary {
  spaceId: string
  spaceName: string
  path: string
  branch: string | null
  /** `keep` unless the caller passed deleteWorktree. */
  action: 'keep' | 'delete'
  deleteBranch: boolean
  /** Null when Git was not asked (the worktree is kept) or could not answer. */
  uncommittedFileCount: number | null
  /** Null when not checked (the branch is kept) or when Git could not decide. */
  branchMerged: boolean | null
  removed?: boolean
  deletedBranch?: string | null
  error?: string
}

export type ArchiveSpaceLoss =
  | { kind: 'uncommitted_changes'; spaceId: string; path: string; fileCount: number }
  | { kind: 'unmerged_branch'; spaceId: string; path: string; branch: string }

export interface ArchiveSpaceResult {
  changed: boolean
  revision: number
  dryRun: boolean
  projectId: string
  spaceId: string
  name: string
  /** Id of the archive record appended to the project; null for a dry run. */
  archiveRecordId: string | null
  spaces: Array<{ id: string; name: string; parentSpaceId: string | null }>
  nodes: ArchiveSpaceNodeSummary[]
  /** Runtimes of nodes in scope; stopped by the archive, or that a dry run would stop. */
  sessions: ArchiveSpaceSessionSummary[]
  worktrees: ArchiveSpaceWorktreeSummary[]
  /** Work that the requested worktree/branch deletion would destroy. */
  wouldLose: ArchiveSpaceLoss[]
  /** The scope contains the caller's own node: a real run needs includingSelf. */
  requiresIncludingSelf: boolean
  /** wouldLose is not empty: a real run needs discardUncommitted. */
  requiresDiscardUncommitted: boolean
  runtimeCleanup: { attempted: boolean; ok: boolean; failedNodeIds: string[] }
  warnings: string[]
}
