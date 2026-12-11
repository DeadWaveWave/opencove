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
  spaceMoveOperation,
} from '../../../../shared/contracts/controlSurface/operations/domains/space'
import type { ControlSurface } from '../controlSurface'
import { registerOperation } from '../registerOperation'
import { createRuntimeDeps } from './nodeControlRuntime'
import { toNodeControlStateStore } from './nodeControlStateStore'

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

  registerOperation(controlSurface, spaceArchiveOperation, {
    defaultErrorCode: 'common.unexpected',
    handle: async (ctx, input) =>
      await archiveSpace({
        store: toNodeControlStateStore(await deps.getPersistenceStore()),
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
        now: ctx.now(),
        createId: randomUUID,
        assertActive: ctx.assertActive,
      }),
  })
}
