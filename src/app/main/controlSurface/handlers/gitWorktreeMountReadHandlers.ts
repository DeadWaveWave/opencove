import {
  gitWorktreeListBranchesInMountOperation,
  gitWorktreeListWorktreesInMountOperation,
  gitWorktreeStatusSummaryInMountOperation,
  gitWorktreeGetDefaultBranchInMountOperation,
  gitWorktreeGraphInMountOperation,
} from '../../../../shared/contracts/controlSurface/operations/domains/gitWorktree'
import { registerOperation } from '../registerOperation'
import type { ControlSurface } from '../controlSurface'
import type { ApprovedWorkspaceStore } from '../../../../contexts/workspace/infrastructure/approval/ApprovedWorkspaceStoreCore'
import type { WorkerTopologyStore } from '../topology/topologyStore'
import type { GitWorktreePort } from '../../../../contexts/worktree/application/ports'
import {
  getGitDefaultBranchUseCase,
  getGitStatusSummaryUseCase,
  listGitBranchesUseCase,
  listGitWorktreesUseCase,
} from '../../../../contexts/worktree/application/usecases'
import type {
  GetGitDefaultBranchResult,
  GetGitStatusSummaryResult,
  GetGitGraphResult,
  ListGitBranchesResult,
  ListGitWorktreesResult,
} from '../../../../shared/contracts/dto'
import { createAppError } from '../../../../shared/errors/appError'
import {
  fencedMountHandler,
  invokeRemoteValue,
  resolveMountTargetOrThrow,
} from './filesystemMountSupport'
import { mountUriPath } from '../topology/fileUriScope'
import { spellRemoteWorktrees } from './remoteWorktreeSpelling'

export function registerGitWorktreeMountReadHandlers(
  controlSurface: ControlSurface,
  deps: {
    approvedWorkspaces: ApprovedWorkspaceStore
    topology: WorkerTopologyStore
    gitWorktreePort: GitWorktreePort
  },
): void {
  registerOperation(controlSurface, gitWorktreeListBranchesInMountOperation, {
    handle: async (_ctx, payload): Promise<ListGitBranchesResult> => {
      const target = await resolveMountTargetOrThrow({
        topology: deps.topology,
        mountId: payload.mountId,
      })

      if (target.endpointId === 'local') {
        const isApproved = await deps.approvedWorkspaces.isPathApproved(target.rootPath)
        if (!isApproved) {
          throw createAppError('common.approved_path_required', {
            debugMessage: 'gitWorktree.listBranchesInMount repoPath is outside approved roots',
          })
        }

        return await listGitBranchesUseCase(deps.gitWorktreePort, { repoPath: target.rootPath })
      }

      return await invokeRemoteValue<ListGitBranchesResult>({
        topology: deps.topology,
        endpointId: target.endpointId,
        kind: 'query',
        id: 'gitWorktree.listBranches',
        payload: { repoPath: target.rootPath },
      })
    },
    defaultErrorCode: 'worktree.list_branches_failed',
  })

  registerOperation(controlSurface, gitWorktreeListWorktreesInMountOperation, {
    handle: async (_ctx, payload): Promise<ListGitWorktreesResult> => {
      const target = await resolveMountTargetOrThrow({
        topology: deps.topology,
        mountId: payload.mountId,
      })

      if (target.endpointId === 'local') {
        const isApproved = await deps.approvedWorkspaces.isPathApproved(target.rootPath)
        if (!isApproved) {
          throw createAppError('common.approved_path_required', {
            debugMessage: 'gitWorktree.listWorktreesInMount repoPath is outside approved roots',
          })
        }

        return await listGitWorktreesUseCase(deps.gitWorktreePort, { repoPath: target.rootPath })
      }

      const listed = await invokeRemoteValue<ListGitWorktreesResult>({
        topology: deps.topology,
        endpointId: target.endpointId,
        kind: 'query',
        id: 'gitWorktree.listWorktrees',
        payload: { repoPath: target.rootPath },
      })
      return {
        ...listed,
        worktrees: await spellRemoteWorktrees(deps.topology, target, listed.worktrees),
      }
    },
    defaultErrorCode: 'worktree.list_worktrees_failed',
  })

  registerOperation(controlSurface, gitWorktreeStatusSummaryInMountOperation, {
    handle: fencedMountHandler(
      { topology: deps.topology },
      gitWorktreeStatusSummaryInMountOperation.id,
      async (_ctx, { target, input }): Promise<GetGitStatusSummaryResult> => {
        const repoPath = mountUriPath(input.uri, 'gitWorktree.statusSummaryInMount uri')

        if (target.endpointId === 'local') {
          const isApproved = await deps.approvedWorkspaces.isPathApproved(repoPath)
          if (!isApproved) {
            throw createAppError('common.approved_path_required', {
              debugMessage: 'gitWorktree.statusSummaryInMount repoPath is outside approved roots',
            })
          }

          return await getGitStatusSummaryUseCase(deps.gitWorktreePort, { repoPath })
        }

        return await invokeRemoteValue<GetGitStatusSummaryResult>({
          topology: deps.topology,
          endpointId: target.endpointId,
          kind: 'query',
          id: 'gitWorktree.statusSummary',
          payload: { repoPath },
        })
      },
    ),
    defaultErrorCode: 'worktree.status_summary_failed',
  })

  registerOperation(controlSurface, gitWorktreeGetDefaultBranchInMountOperation, {
    handle: async (_ctx, payload): Promise<GetGitDefaultBranchResult> => {
      const target = await resolveMountTargetOrThrow({
        topology: deps.topology,
        mountId: payload.mountId,
      })

      if (target.endpointId === 'local') {
        const isApproved = await deps.approvedWorkspaces.isPathApproved(target.rootPath)
        if (!isApproved) {
          throw createAppError('common.approved_path_required', {
            debugMessage: 'gitWorktree.getDefaultBranchInMount repoPath is outside approved roots',
          })
        }

        return await getGitDefaultBranchUseCase(deps.gitWorktreePort, { repoPath: target.rootPath })
      }

      return await invokeRemoteValue<GetGitDefaultBranchResult>({
        topology: deps.topology,
        endpointId: target.endpointId,
        kind: 'query',
        id: 'gitWorktree.getDefaultBranch',
        payload: { repoPath: target.rootPath },
      })
    },
    defaultErrorCode: 'worktree.get_default_branch_failed',
  })

  registerOperation(controlSurface, gitWorktreeGraphInMountOperation, {
    handle: fencedMountHandler(
      { topology: deps.topology },
      gitWorktreeGraphInMountOperation.id,
      async (_ctx, { target, input }): Promise<GetGitGraphResult> => {
        const repoPath = mountUriPath(input.uri, 'gitWorktree.graphInMount uri')
        if (target.endpointId === 'local') {
          const isApproved = await deps.approvedWorkspaces.isPathApproved(repoPath)
          if (!isApproved) {
            throw createAppError('common.approved_path_required', {
              debugMessage: 'gitWorktree.graphInMount repoPath is outside approved roots',
            })
          }
          return await deps.gitWorktreePort.getGraph({ repoPath, limit: input.limit })
        }
        return await invokeRemoteValue<GetGitGraphResult>({
          topology: deps.topology,
          endpointId: target.endpointId,
          kind: 'query',
          id: 'gitWorktree.graph',
          payload: { repoPath, limit: input.limit },
        })
      },
    ),
    defaultErrorCode: 'worktree.status_summary_failed',
  })
}
