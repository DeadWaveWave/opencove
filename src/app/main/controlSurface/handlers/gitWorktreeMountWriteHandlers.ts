import {
  gitWorktreeCreateInMountOperation,
  gitWorktreeRemoveInMountOperation,
  gitWorktreeRenameBranchInMountOperation,
} from '../../../../shared/contracts/controlSurface/operations/domains/gitWorktree'
import { registerOperation } from '../registerOperation'
import type { ControlSurface } from '../controlSurface'
import type { ApprovedWorkspaceStore } from '../../../../contexts/workspace/infrastructure/approval/ApprovedWorkspaceStoreCore'
import type { WorkerTopologyStore } from '../topology/topologyStore'
import type { GitWorktreePort } from '../../../../contexts/worktree/application/ports'
import {
  createGitWorktreeUseCase,
  removeGitWorktreeUseCase,
  renameGitBranchUseCase,
} from '../../../../contexts/worktree/application/usecases'
import type {
  CreateGitWorktreeResult,
  RemoveGitWorktreeResult,
} from '../../../../shared/contracts/dto'
import { createAppError } from '../../../../shared/errors/appError'
import { fencedMountHandler, invokeRemoteValue } from './filesystemMountSupport'
import { mountUriPath } from '../topology/fileUriScope'
import { spellRemoteWorktrees } from './remoteWorktreeSpelling'

export function registerGitWorktreeMountWriteHandlers(
  controlSurface: ControlSurface,
  deps: {
    approvedWorkspaces: ApprovedWorkspaceStore
    topology: WorkerTopologyStore
    gitWorktreePort: GitWorktreePort
  },
): void {
  registerOperation(controlSurface, gitWorktreeCreateInMountOperation, {
    handle: fencedMountHandler(
      { topology: deps.topology },
      gitWorktreeCreateInMountOperation.id,
      async (_ctx, { target, input }): Promise<CreateGitWorktreeResult> => {
        const worktreesRoot = mountUriPath(
          input.worktreesRootUri,
          'gitWorktree.createInMount worktreesRootUri',
        )
        const repoPath = target.rootPath

        if (target.endpointId === 'local') {
          const [repoApproved, worktreesRootApproved] = await Promise.all([
            deps.approvedWorkspaces.isPathApproved(repoPath),
            deps.approvedWorkspaces.isPathApproved(worktreesRoot),
          ])

          if (!repoApproved || !worktreesRootApproved) {
            throw createAppError('common.approved_path_required', {
              debugMessage: 'gitWorktree.createInMount path is outside approved roots',
            })
          }

          const created = await createGitWorktreeUseCase(deps.gitWorktreePort, {
            repoPath,
            worktreesRoot,
            branchMode: input.branchMode,
          })
          await deps.approvedWorkspaces.registerRoot(created.worktree.path)
          return created
        }

        const created = await invokeRemoteValue<CreateGitWorktreeResult>({
          topology: deps.topology,
          endpointId: target.endpointId,
          kind: 'command',
          id: 'gitWorktree.create',
          payload: { repoPath, worktreesRoot, branchMode: input.branchMode },
        })
        const [worktree] = await spellRemoteWorktrees(deps.topology, target, [created.worktree])
        return { ...created, worktree }
      },
    ),
    defaultErrorCode: 'worktree.create_failed',
  })

  registerOperation(controlSurface, gitWorktreeRemoveInMountOperation, {
    handle: fencedMountHandler(
      { topology: deps.topology },
      gitWorktreeRemoveInMountOperation.id,
      async (_ctx, { target, input }): Promise<RemoveGitWorktreeResult> => {
        const worktreePath = mountUriPath(
          input.worktreeUri,
          'gitWorktree.removeInMount worktreeUri',
        )
        const repoPath = target.rootPath

        if (target.endpointId === 'local') {
          const [repoApproved, worktreeApproved] = await Promise.all([
            deps.approvedWorkspaces.isPathApproved(repoPath),
            deps.approvedWorkspaces.isPathApproved(worktreePath),
          ])

          if (!repoApproved || !worktreeApproved) {
            throw createAppError('common.approved_path_required', {
              debugMessage: 'gitWorktree.removeInMount path is outside approved roots',
            })
          }

          return await removeGitWorktreeUseCase(deps.gitWorktreePort, {
            repoPath,
            worktreePath,
            force: input.force,
            deleteBranch: input.deleteBranch,
          })
        }

        return await invokeRemoteValue<RemoveGitWorktreeResult>({
          topology: deps.topology,
          endpointId: target.endpointId,
          kind: 'command',
          id: 'gitWorktree.remove',
          payload: {
            repoPath,
            worktreePath,
            force: input.force,
            deleteBranch: input.deleteBranch,
          },
        })
      },
    ),
    defaultErrorCode: 'worktree.remove_failed',
  })

  registerOperation(controlSurface, gitWorktreeRenameBranchInMountOperation, {
    handle: fencedMountHandler(
      { topology: deps.topology },
      gitWorktreeRenameBranchInMountOperation.id,
      async (_ctx, { target, input }): Promise<void> => {
        const worktreePath = mountUriPath(
          input.worktreeUri,
          'gitWorktree.renameBranchInMount worktreeUri',
        )
        const repoPath = target.rootPath

        if (target.endpointId === 'local') {
          const [repoApproved, worktreeApproved] = await Promise.all([
            deps.approvedWorkspaces.isPathApproved(repoPath),
            deps.approvedWorkspaces.isPathApproved(worktreePath),
          ])

          if (!repoApproved || !worktreeApproved) {
            throw createAppError('common.approved_path_required', {
              debugMessage: 'gitWorktree.renameBranchInMount path is outside approved roots',
            })
          }

          await renameGitBranchUseCase(deps.gitWorktreePort, {
            repoPath,
            worktreePath,
            currentName: input.currentName,
            nextName: input.nextName,
          })
          return
        }

        await invokeRemoteValue<void>({
          topology: deps.topology,
          endpointId: target.endpointId,
          kind: 'command',
          id: 'gitWorktree.renameBranch',
          payload: {
            repoPath,
            worktreePath,
            currentName: input.currentName,
            nextName: input.nextName,
          },
        })
      },
    ),
    defaultErrorCode: 'worktree.rename_branch_failed',
  })
}
