import type {
  RenameProjectInput,
  RenameProjectResult,
} from '../../../../shared/contracts/dto/projectControl'
import { createAppError } from '../../../../shared/errors/appError'
import { commitNodeMutation } from '../nodeControl/nodeMutationCommit'
import {
  replaceNodeControlWorkspace,
  requireNodeControlState,
  type NodeControlAppState,
  type NodeControlAppStateStore,
} from '../nodeControl/nodeControlState'

function requireProject(state: NodeControlAppState, projectId: string) {
  const workspace = state.workspaces.find(candidate => candidate.id === projectId)
  if (!workspace) {
    throw createAppError('project.not_found', {
      debugMessage: `Unknown project id: ${projectId}`,
    })
  }
  return workspace
}

/** Same rules as the project context menu: the trimmed name replaces the old one, no uniqueness. */
export async function renameProject(options: {
  store: NodeControlAppStateStore
  input: RenameProjectInput
  assertActive?: () => void
}): Promise<RenameProjectResult> {
  const { projectId, name } = options.input
  const current = requireProject(
    requireNodeControlState(await options.store.readAppState()),
    projectId,
  )
  if (current.name === name) {
    return {
      changed: false,
      revision: await options.store.readAppStateRevision(),
      id: projectId,
      name,
      previousName: name,
      warnings: [],
    }
  }

  // One CAS write; a concurrent edit replans against the new snapshot.
  const committed = await commitNodeMutation({
    store: options.store,
    assertActive: options.assertActive,
    plan: state => {
      const workspace = requireProject(state, projectId)
      return {
        state: replaceNodeControlWorkspace(state, { ...workspace, name }),
        value: { previousName: workspace.name },
        unchanged: workspace.name === name,
      }
    },
  })
  return {
    changed: committed.previousName !== name,
    revision: committed.revision,
    id: projectId,
    name,
    previousName: committed.previousName,
    warnings: [],
  }
}
