import type {
  GitWorktreeInfo,
  RemoveGitWorktreeInput,
  RemoveGitWorktreeResult,
} from '../../../../shared/contracts/dto'
import type {
  ArchiveSpaceInput,
  ArchiveSpaceLoss,
  ArchiveSpaceResult,
  ArchiveSpaceWorktreeSummary,
} from '../../../../shared/contracts/dto/spaceLifecycle'
import type { NormalizedPersistedSpaceArchiveGitSnapshot } from '../../../../shared/contracts/normalizedPersistedAppState'
import { createAppError } from '../../../../shared/errors/appError'
import { scopePathKey } from '../../../../shared/utils/mountPathScope'
import { commitNodeMutation } from './nodeMutationCommit'
import { closedNodeSession, stopRemovedNodeRuntime } from './nodeControlDelete'
import { isNodeSessionLive, sessionMayBeLive } from './nodeSessionLive'
import {
  grantTargetRefusal,
  type EndSessionRule,
} from '../../../../shared/errors/grantTargetRefusal'
import {
  replaceNodeControlWorkspace,
  requireNodeControlState,
  type NodeControlAppState,
  type NodeControlAppStateStore,
  type NodeControlWorkspace,
} from './nodeControlState'
import type { NodeControlRuntimeDeps } from './nodeControlUseCases'
import { buildWorkerSpaceArchiveRecord, isSavedInSpaceArchiveRecord } from './spaceArchiveRecord'
import {
  applySpaceArchive,
  resolveWorkerSpaceArchiveScope,
  type WorkerSpaceArchiveScope,
} from './spaceArchivePlan'

export interface SpaceArchiveGitPort {
  isPathApproved: (path: string) => Promise<boolean>
  listWorktrees: (repoPath: string) => Promise<GitWorktreeInfo[]>
  countUncommittedFiles: (worktreePath: string) => Promise<number>
  /** True when `branch` is merged into the default branch; null when Git cannot decide. */
  isBranchMerged: (repoPath: string, branch: string) => Promise<boolean | null>
  removeWorktree: (input: RemoveGitWorktreeInput) => Promise<RemoveGitWorktreeResult>
}

type Runtime = Pick<NodeControlRuntimeDeps, 'killSession' | 'closeWebsiteNode' | 'closePluginNode'>

function locate(state: NodeControlAppState, spaceId: string): NodeControlWorkspace {
  const workspace = state.workspaces.find(candidate =>
    candidate.spaces.some(space => space.id === spaceId),
  )
  if (!workspace) {
    throw createAppError('space.not_found', {
      debugMessage: `Space ${JSON.stringify(spaceId)} was not found.`,
    })
  }
  return workspace
}

function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'debugMessage' in error) {
    return String((error as { debugMessage?: unknown }).debugMessage ?? 'failed')
  }
  return error instanceof Error ? error.message : String(error)
}

async function listScopeWorktrees(
  git: SpaceArchiveGitPort,
  workspace: NodeControlWorkspace,
  input: ArchiveSpaceInput,
  warnings: string[],
): Promise<GitWorktreeInfo[]> {
  if (!(await git.isPathApproved(workspace.path))) {
    if (input.deleteWorktree) {
      throw createAppError('common.approved_path_required', {
        debugMessage: 'The project folder is outside approved roots; worktrees cannot be removed.',
      })
    }
    warnings.push('worktree_status_unavailable')
    return []
  }
  try {
    return await git.listWorktrees(workspace.path)
  } catch (error) {
    // Kept worktrees lose nothing, so a project without Git can still be archived.
    if (input.deleteWorktree) {
      throw error
    }
    warnings.push('worktree_status_unavailable')
    return []
  }
}

/** Read-only Git preflight: what each worktree in scope would do and what it would destroy. */
async function inspectWorktrees(
  git: SpaceArchiveGitPort,
  workspace: NodeControlWorkspace,
  scope: WorkerSpaceArchiveScope,
  input: ArchiveSpaceInput,
): Promise<{ worktrees: ArchiveSpaceWorktreeSummary[]; wouldLose: ArchiveSpaceLoss[] }> {
  const worktrees: ArchiveSpaceWorktreeSummary[] = []
  const wouldLose: ArchiveSpaceLoss[] = []
  for (const binding of scope.worktrees) {
    const { path, branch } = binding.worktree
    const summary: ArchiveSpaceWorktreeSummary = {
      spaceId: binding.space.id,
      spaceName: binding.space.name,
      path,
      branch: branch ?? null,
      action: input.deleteWorktree ? 'delete' : 'keep',
      deleteBranch: input.deleteBranch === true && !!branch,
      uncommittedFileCount: null,
      branchMerged: null,
    }
    if (input.deleteWorktree) {
      // eslint-disable-next-line no-await-in-loop -- Approval is checked per worktree, in order.
      if (!(await git.isPathApproved(path))) {
        throw createAppError('common.approved_path_required', {
          debugMessage: `Worktree ${JSON.stringify(path)} is outside approved roots.`,
        })
      }
      // eslint-disable-next-line no-await-in-loop -- Git status runs once per worktree, in order.
      const fileCount = await git.countUncommittedFiles(path)
      summary.uncommittedFileCount = fileCount
      if (fileCount > 0) {
        wouldLose.push({ kind: 'uncommitted_changes', spaceId: binding.space.id, path, fileCount })
      }
    }
    if (summary.deleteBranch && branch) {
      // eslint-disable-next-line no-await-in-loop -- Branch checks run once per worktree, in order.
      const merged = await git.isBranchMerged(workspace.path, branch)
      summary.branchMerged = merged
      // An undecidable merge state is reported as a loss: deletion is never assumed safe.
      if (merged !== true) {
        wouldLose.push({ kind: 'unmerged_branch', spaceId: binding.space.id, path, branch })
      }
    }
    worktrees.push(summary)
  }
  return { worktrees, wouldLose }
}

/** The GUI's archive git snapshot: the worktree checked out at the target Space's directory. */
function gitSnapshot(
  workspace: NodeControlWorkspace,
  scope: WorkerSpaceArchiveScope,
  worktrees: GitWorktreeInfo[],
): NormalizedPersistedSpaceArchiveGitSnapshot {
  const directory = scope.target.directoryPath.trim() || workspace.path
  const onRoot = scopePathKey(directory) === scopePathKey(workspace.path)
  const current = worktrees.find(entry => scopePathKey(entry.path) === scopePathKey(directory))
  return {
    worktreePath: current?.path ?? (onRoot ? workspace.path : directory),
    branch: current?.branch ?? null,
    head: current?.head ?? null,
    // The GUI may add a GitHub pull request; the Worker does not query GitHub here.
    pullRequest: null,
  }
}

function lossMessage(losses: ArchiveSpaceLoss[]): string {
  return losses
    .map(loss =>
      loss.kind === 'uncommitted_changes'
        ? `${loss.fileCount} uncommitted file(s) in ${loss.path}`
        : `unmerged branch ${JSON.stringify(loss.branch)}`,
    )
    .join('; ')
}

/**
 * Worker-side equivalent of the GUI's Archive for one Space subtree.
 *
 * State owners: the document is Worker app state (CAS revision); runtimes belong to the Worker
 * session owner; worktrees and branches belong to Git.
 *
 * Order and failure model:
 * 1. Read-only preflight: scope (shared planner), the caller's right to end the live sessions in
 *    scope (a dry run is refused alike), self protection, Git status of worktrees that would be
 *    deleted. Any refusal here, and every dry run, changes nothing.
 * 2. COMMIT POINT: one CAS write (commitNodeMutation) removes the Spaces and nodes in scope and
 *    appends the archive record together. A conflict replans on the fresh document, re-checking
 *    self protection; if the set of Spaces in scope changed, the archive stops unwritten. Before
 *    this write nothing has changed anywhere; after it the archive has happened.
 * 3. Runtimes of removed nodes are stopped exactly like node deletion. A runtime that refuses to
 *    stop does not undo the commit: its node id is reported in runtimeCleanup.failedNodeIds with
 *    the warning runtime_stop_failed.
 * 4. Requested worktree/branch removal runs last, one worktree at a time. A failed Git step never
 *    touches the document (already consistent): the worktree is reported with removed: false and
 *    an error, plus the warning worktree_remove_failed, and stays on disk for manual cleanup.
 */
export async function archiveSpace(options: {
  store: NodeControlAppStateStore
  runtime: Runtime
  git: SpaceArchiveGitPort
  input: ArchiveSpaceInput
  callerNodeId: string | null
  /** Whether the caller may end this node's live session; absent means it may. */
  mayEndSession?: EndSessionRule
  now: Date
  createId: () => string
  assertActive?: () => void
}): Promise<ArchiveSpaceResult> {
  const { input, git } = options
  const warnings: string[] = []
  const revision = await options.store.readAppStateRevision()
  const state = requireNodeControlState(await options.store.readAppState())
  const workspace = locate(state, input.spaceId)
  const worktreeList = await listScopeWorktrees(git, workspace, input, warnings)
  const scope = resolveWorkerSpaceArchiveScope(workspace, input.spaceId, worktreeList)
  const inspected = await inspectWorktrees(git, workspace, scope, input)
  const containsSelf = (nodes: WorkerSpaceArchiveScope['nodes']) =>
    !!options.callerNodeId && nodes.some(node => node.id === options.callerNodeId)
  const summary = {
    projectId: workspace.id,
    spaceId: scope.target.id,
    name: scope.target.name,
    spaces: scope.spaces.map(space => ({
      id: space.id,
      name: space.name,
      parentSpaceId: space.parentSpaceId ?? null,
    })),
    nodes: scope.nodes.map(node => ({
      id: node.id,
      kind: node.kind,
      title: node.title,
      spaceId: scope.spaces.find(space => space.nodeIds.includes(node.id))!.id,
      saved: isSavedInSpaceArchiveRecord(node),
    })),
    // Read before the write, as node delete does: ownership is gone once the node is.
    sessions: sessionSummaries(
      scope.nodes,
      new Set(
        scope.nodes
          .filter(node => node.sessionId && (options.store.isManagedNode?.(node.id) ?? false))
          .map(node => node.id),
      ),
    ),
    worktrees: inspected.worktrees,
    wouldLose: inspected.wouldLose,
    requiresIncludingSelf: containsSelf(scope.nodes),
    requiresDiscardUncommitted: inspected.wouldLose.length > 0,
  }
  const isLive = (node: WorkerSpaceArchiveScope['nodes'][number]) =>
    isNodeSessionLive(node, options.store.observeTerminalRun)
  // An archive is one write: a session the caller may not end refuses the whole request, and a
  // dry run answers the same (as node.delete's does).
  const mayBeLive = (node: WorkerSpaceArchiveScope['nodes'][number]) =>
    sessionMayBeLive(node, options.store.observeTerminalRun)
  await assertMayEndSessions(scope.nodes.filter(mayBeLive), options.mayEndSession)
  if (input.dryRun) {
    return {
      // What the real run would do: an archive always removes the Space.
      changed: true,
      revision,
      dryRun: true,
      archiveRecordId: null,
      ...summary,
      runtimeCleanup: { attempted: false, ok: true, failedNodeIds: [] },
      warnings,
    }
  }
  if (summary.requiresIncludingSelf && !input.includingSelf) {
    throw selfError(options.callerNodeId!)
  }
  if (summary.requiresDiscardUncommitted && !input.discardUncommitted) {
    throw createAppError('worktree.remove_uncommitted_changes', {
      debugMessage: `Archiving with the requested deletion would lose: ${lossMessage(inspected.wouldLose)}. Nothing was changed.`,
      details: { wouldLose: inspected.wouldLose },
    })
  }

  const recordId = options.createId()
  const snapshot = gitSnapshot(workspace, scope, worktreeList)
  const committed = await commitNodeMutation({
    store: options.store,
    assertActive: options.assertActive,
    plan: async current => {
      const target = locate(current, input.spaceId)
      const fresh = resolveWorkerSpaceArchiveScope(target, input.spaceId, worktreeList)
      const sameSpaces =
        fresh.archivedSpaceIds.size === scope.archivedSpaceIds.size &&
        [...fresh.archivedSpaceIds].every(id => scope.archivedSpaceIds.has(id))
      if (!sameSpaces) {
        throw createAppError('persistence.invalid_state', {
          debugMessage:
            'The spaces inside this space changed while archiving. Nothing was changed; inspect it again with --dry-run.',
        })
      }
      if (containsSelf(fresh.nodes) && !input.includingSelf) {
        throw selfError(options.callerNodeId!)
      }
      await assertMayEndSessions(fresh.nodes.filter(mayBeLive), options.mayEndSession)
      const record = buildWorkerSpaceArchiveRecord({
        spaces: fresh.spaces,
        nodes: fresh.nodes,
        git: snapshot,
        archivedAt: options.now.toISOString(),
        recordId,
      })
      const next = applySpaceArchive(target, fresh, record, options.now)
      return {
        state: replaceNodeControlWorkspace(current, next),
        value: {
          removed: fresh.nodes,
          spaces: fresh.spaces,
          // Read before the write, as node delete does: ownership is gone once the node is.
          managedNodeIds: fresh.nodes
            .filter(node => options.store.isManagedNode?.(node.id) ?? false)
            .map(node => node.id),
          liveNodeIds: fresh.nodes.filter(isLive).map(node => node.id),
        },
      }
    },
  })

  const { runtimeCleanup, cleanupById } = await stopRuntimes(
    options.runtime,
    committed.removed,
    new Set(committed.managedNodeIds),
  )
  const liveNodeIds = new Set(committed.liveNodeIds)
  if (!runtimeCleanup.ok) {
    warnings.push('runtime_stop_failed')
  }
  const worktrees = await removeWorktrees(git, workspace.path, inspected.worktrees, input)
  if (worktrees.some(worktree => worktree.removed === false)) {
    warnings.push('worktree_remove_failed')
  }
  if (worktrees.some(worktree => worktree.removed === true && worktree.error)) {
    warnings.push('branch_delete_failed')
  }
  return {
    changed: true,
    revision: committed.revision,
    dryRun: false,
    archiveRecordId: recordId,
    ...summary,
    // Report what was removed at the commit point, which may include nodes added since preflight.
    nodes: committed.removed.map(node => ({
      id: node.id,
      kind: node.kind,
      title: node.title,
      spaceId: committed.spaces.find(space => space.nodeIds.includes(node.id))!.id,
      saved: isSavedInSpaceArchiveRecord(node),
    })),
    sessions: sessionSummaries(committed.removed, new Set(committed.managedNodeIds)).map(row => {
      const cleanup = cleanupById.get(row.nodeId)
      // A managed Claude session is kept (see sessionSummaries): it reports no stop.
      return row.kept || !cleanup
        ? row
        : { ...row, session: closedNodeSession(liveNodeIds.has(row.nodeId), cleanup) }
    }),
    worktrees,
    runtimeCleanup,
    warnings,
  }
}

/**
 * Sessions in scope; a session OpenCove manages for a Claude agent is not stopped by the archive:
 * it is marked `kept` with `keptReason: 'managed_claude_session'`.
 */
function sessionSummaries(nodes: WorkerSpaceArchiveScope['nodes'], managed: ReadonlySet<string>) {
  return nodes
    .filter(node => node.sessionId)
    .map(node => ({
      nodeId: node.id,
      sessionId: node.sessionId!,
      kind: node.kind,
      ...(managed.has(node.id)
        ? { kept: true, keptReason: 'managed_claude_session' as const }
        : {}),
    }))
}

function selfError(callerNodeId: string) {
  // Not an authorization failure: the caller may archive it once it says so explicitly.
  return createAppError('common.invalid_input', {
    debugMessage: `This space contains your own node (${callerNodeId}); archiving it would close you. Nothing was changed. Pass includingSelf (CLI: --including-self) to archive it anyway.`,
    details: { reason: 'including_self_required', nodeId: callerNodeId },
  })
}

/** The same runtime cleanup node deletion performs, for every removed node. */
async function stopRuntimes(
  runtime: Runtime,
  nodes: WorkerSpaceArchiveScope['nodes'],
  managedNodeIds: Set<string>,
): Promise<{
  runtimeCleanup: ArchiveSpaceResult['runtimeCleanup']
  cleanupById: Map<string, { attempted: boolean; ok: boolean }>
}> {
  const results = await Promise.all(
    nodes.map(async node => ({
      id: node.id,
      ...(await stopRemovedNodeRuntime(node, managedNodeIds.has(node.id), runtime)),
    })),
  )
  const failedNodeIds = results.filter(result => !result.ok).map(result => result.id)
  return {
    runtimeCleanup: {
      attempted: results.some(result => result.attempted),
      ok: failedNodeIds.length === 0,
      failedNodeIds,
    },
    cleanupById: new Map(results.map(result => [result.id, result])),
  }
}

async function assertMayEndSessions(
  liveNodes: WorkerSpaceArchiveScope['nodes'],
  mayEndSession: EndSessionRule | undefined,
): Promise<void> {
  if (!mayEndSession) {
    return
  }
  const allowed = await Promise.all(liveNodes.map(node => mayEndSession.allows(node.id)))
  const refused = liveNodes.filter((_node, index) => !allowed[index]).map(node => node.id)
  if (refused.length > 0) {
    throw grantTargetRefusal(mayEndSession.refusal, 'space.archive', { nodeIds: refused })
  }
}

async function removeWorktrees(
  git: SpaceArchiveGitPort,
  repoPath: string,
  worktrees: ArchiveSpaceWorktreeSummary[],
  input: ArchiveSpaceInput,
): Promise<ArchiveSpaceWorktreeSummary[]> {
  const result: ArchiveSpaceWorktreeSummary[] = []
  for (const worktree of worktrees) {
    if (worktree.action !== 'delete') {
      result.push(worktree)
      continue
    }
    try {
      // The preview ran before the sessions stopped: an agent may have committed since. Without
      // an explicit discard the branch is deleted only if it is still merged at this point.
      const keepBranch =
        worktree.deleteBranch &&
        worktree.branch !== null &&
        input.discardUncommitted !== true &&
        // eslint-disable-next-line no-await-in-loop -- Branch checks run once per worktree, in order.
        (await git.isBranchMerged(repoPath, worktree.branch)) !== true
      // eslint-disable-next-line no-await-in-loop -- Git worktree removal is serialized per repo.
      const removed = await git.removeWorktree({
        repoPath,
        worktreePath: worktree.path,
        force: input.discardUncommitted === true,
        deleteBranch: worktree.deleteBranch && !keepBranch,
      })
      const branchError = keepBranch
        ? `Branch ${worktree.branch} was kept: it gained commits that are not merged.`
        : removed.branchDeleteError
          ? errorMessage(removed.branchDeleteError)
          : null
      result.push({
        ...worktree,
        removed: true,
        deletedBranch: removed.deletedBranchName,
        ...(branchError ? { error: branchError } : {}),
      })
    } catch (error) {
      result.push({ ...worktree, removed: false, error: errorMessage(error) })
    }
  }
  return result
}
