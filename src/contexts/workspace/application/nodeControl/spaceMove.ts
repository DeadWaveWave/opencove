import type { GitWorktreeInfo } from '../../../../shared/contracts/dto'
import type {
  MoveSpaceInput,
  MoveSpaceResult,
} from '../../../../shared/contracts/dto/spaceLifecycle'
import { createAppError } from '../../../../shared/errors/appError'
import { commitNodeMutation } from './nodeMutationCommit'
import {
  replaceNodeControlWorkspace,
  requireNodeControlState,
  type NodeControlAppState,
  type NodeControlAppStateStore,
} from './nodeControlState'
import { planSpaceMove } from './spaceMoveLayout'

function planFromState(
  state: NodeControlAppState,
  input: MoveSpaceInput,
  worktrees: GitWorktreeInfo[],
): { state: NodeControlAppState; value: Omit<MoveSpaceResult, 'revision'> } {
  const workspace = state.workspaces.find(candidate =>
    candidate.spaces.some(space => space.id === input.spaceId),
  )
  if (!workspace) {
    throw createAppError('space.not_found')
  }
  const plan = planSpaceMove(workspace, input, worktrees)
  return {
    state: replaceNodeControlWorkspace(state, plan.workspace),
    value: {
      changed: plan.changed,
      dryRun: input.dryRun === true,
      id: plan.space.id,
      name: plan.space.name,
      projectId: workspace.id,
      parentSpaceId: plan.space.parentSpaceId ?? null,
      previousParentSpaceId: plan.previousParentSpaceId,
      rect: plan.space.rect,
      previousRect: plan.previousRect,
      delta: plan.delta,
      movedSpaceIds: plan.movedSpaceIds,
      movedNodeIds: plan.movedNodeIds,
      resizedSpaceIds: plan.resizedSpaceIds,
      warnings: plan.overlaps.length > 0 ? ['space_overlap'] : [],
    },
  }
}

/**
 * One CAS write through commitNodeMutation: Spaces and member nodes move together, membership and
 * runtimes are untouched. A dry run, or a move that changes nothing, writes nothing.
 */
export async function moveSpace(options: {
  store: NodeControlAppStateStore
  input: MoveSpaceInput
  /** Git worktrees of a project; only read for a reparent, to keep one worktree per chain. */
  listWorktrees?: (repoPath: string) => Promise<GitWorktreeInfo[]>
  assertActive?: () => void
}): Promise<MoveSpaceResult> {
  const { input } = options
  const loadWorktrees = async (state: NodeControlAppState) => {
    const workspace = state.workspaces.find(candidate =>
      candidate.spaces.some(space => space.id === input.spaceId),
    )
    if (!input.to || !workspace || !options.listWorktrees) {
      return []
    }
    // Not a Git repository (or Git unavailable) means no Space can be a worktree.
    return await options.listWorktrees(workspace.path).catch(() => [])
  }
  const revision = await options.store.readAppStateRevision()
  const state = requireNodeControlState(await options.store.readAppState())
  const preview = planFromState(state, input, await loadWorktrees(state))
  // Already in the requested state is success without a write.
  if (input.dryRun || !preview.value.changed) {
    return { ...preview.value, revision }
  }
  return await commitNodeMutation({
    store: options.store,
    assertActive: options.assertActive,
    plan: async current => {
      const plan = planFromState(current, input, await loadWorktrees(current))
      return { ...plan, unchanged: !plan.value.changed }
    },
  })
}
