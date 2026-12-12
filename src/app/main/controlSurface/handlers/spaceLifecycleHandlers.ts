import { randomUUID } from 'node:crypto'
import type { ApprovedWorkspaceStore } from '../../../../contexts/workspace/infrastructure'
import {
  archiveSpace,
  moveSpace,
  type SpaceArchiveGitPort,
} from '../../../../contexts/workspace/application'
import {
  getGitStatusSummary,
  isGitBranchMergedIntoDefault,
  listGitWorktrees,
  removeGitWorktree,
} from '../../../../contexts/worktree/infrastructure'
import type { PersistenceStore } from '../../../../platform/persistence/sqlite/PersistenceStore'
import {
  spaceArchiveOperation,
  spaceListArchivedOperation,
  spaceMoveOperation,
} from '../../../../shared/contracts/controlSurface/operations/domains/space'
import type { ListSpaceArchivesResult } from '../../../../shared/contracts/dto'
import { createAppError } from '../../../../shared/errors/appError'
import { normalizePersistedAppState } from '../../../../platform/persistence/sqlite/normalize'
import { isPersistedSpaceArchiveRecord } from '../../../../shared/sync/persistedArchiveValidation'
import type { ControlSurface } from '../controlSurface'
import { registerOperation } from '../registerOperation'
import { createRuntimeDeps } from './nodeControlRuntime'
import { toNodeControlStateStore } from './nodeControlStateStore'
import { grantMayEndSession } from '../grantTargetGuard'
import type { TerminalRunRegistry } from './terminalHandlers'

function createDefaultGitPort(approvedWorkspaces: ApprovedWorkspaceStore): SpaceArchiveGitPort {
  return {
    isPathApproved: path => approvedWorkspaces.isPathApproved(path),
    listWorktrees: async repoPath => (await listGitWorktrees({ repoPath })).worktrees,
    countUncommittedFiles: async worktreePath =>
      (await getGitStatusSummary({ repoPath: worktreePath })).changedFileCount,
    isBranchMerged: (repoPath, branch) => isGitBranchMergedIntoDefault({ repoPath, branch }),
    removeWorktree: input => removeGitWorktree(input),
  }
}

/**
 * Members of the archived Spaces the record did not save (windows closed without a snapshot); null
 * when it keeps no Space members. Records keep only members that were nodes when archived (the
 * Worker's builder and the GUI's loaded state both drop dangling ids), so each one counted here
 * was a window that space archive listed.
 */
function closedWithoutSnapshot(record: {
  nodes?: { id: string }[]
  spaces?: { nodeIds?: string[] }[]
}): number | null {
  if (!record.spaces?.length) {
    return null
  }
  const saved = new Set((record.nodes ?? []).map(node => node.id))
  const members = new Set(record.spaces.flatMap(space => space.nodeIds ?? []))
  return [...members].filter(id => !saved.has(id)).length
}

/** space.listArchived: the records space.archive saved, as the app's archive window lists them. */
async function listSpaceArchives(
  store: PersistenceStore,
  projectId: string,
): Promise<ListSpaceArchivesResult> {
  const state = normalizePersistedAppState(await store.readAppState())
  const workspace = state?.workspaces.find(candidate => candidate.id === projectId)
  if (!workspace) {
    throw createAppError('project.not_found', {
      debugMessage: `space.listArchived: unknown project id: ${projectId}`,
    })
  }
  // Stored records are opaque to the persistence layer; skip one the archive window could not show.
  const records = workspace.spaceArchiveRecords
    .filter(isPersistedSpaceArchiveRecord)
    .map(record => ({
      id: record.id,
      spaceId: record.space.id,
      name: record.space.name,
      archivedAt: record.archivedAt,
      nodes: record.nodes?.length ?? 0,
      closed: closedWithoutSnapshot(record),
      branch: record.git?.branch ?? null,
      pullRequest: record.git?.pullRequest?.number ?? null,
    }))
  records.sort((a, b) => (a.archivedAt < b.archivedAt ? 1 : a.archivedAt > b.archivedAt ? -1 : 0))
  return { projectId, records }
}

/** space.move and space.archive: canvas writes owned by the Worker document (CAS). */
export function registerSpaceLifecycleHandlers(
  controlSurface: ControlSurface,
  deps: {
    getPersistenceStore: () => Promise<PersistenceStore>
    approvedWorkspaces: ApprovedWorkspaceStore
    killExactSession?: (sessionId: string) => void | Promise<void>
    closeWebsiteNode?: (nodeId: string) => Promise<void> | void
    closePluginNode?: (nodeId: string) => Promise<void> | void
    gitPort?: SpaceArchiveGitPort
    /** The live-session registry: an archive reports and authorizes what is running now. */
    terminalRuns?: Pick<TerminalRunRegistry, 'observe'>
  },
): void {
  const git = deps.gitPort ?? createDefaultGitPort(deps.approvedWorkspaces)

  registerOperation(controlSurface, spaceMoveOperation, {
    defaultErrorCode: 'common.unexpected',
    handle: async (ctx, input) =>
      await moveSpace({
        store: toNodeControlStateStore(await deps.getPersistenceStore()),
        input,
        listWorktrees: async repoPath =>
          (await git.isPathApproved(repoPath)) ? await git.listWorktrees(repoPath) : [],
        assertActive: ctx.assertActive,
      }),
  })

  registerOperation(controlSurface, spaceListArchivedOperation, {
    defaultErrorCode: 'common.unexpected',
    handle: async (_ctx, input) =>
      await listSpaceArchives(await deps.getPersistenceStore(), input.projectId),
  })

  registerOperation(controlSurface, spaceArchiveOperation, {
    defaultErrorCode: 'common.unexpected',
    handle: async (ctx, input) => {
      const store = {
        ...toNodeControlStateStore(await deps.getPersistenceStore()),
        observeTerminalRun: deps.terminalRuns?.observe,
      }
      return await archiveSpace({
        store,
        runtime: createRuntimeDeps(
          controlSurface,
          ctx,
          deps.closeWebsiteNode,
          deps.closePluginNode,
          undefined,
          deps.killExactSession,
        ),
        git,
        input,
        callerNodeId:
          ctx.requestAuth?.kind === 'session-grant' ? ctx.requestAuth.grant.nodeId : null,
        mayEndSession: grantMayEndSession(ctx, store),
        now: ctx.now(),
        createId: randomUUID,
        assertActive: ctx.assertActive,
      })
    },
  })
}
