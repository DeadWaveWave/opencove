import {
  isSameComparablePath,
  resolveBestMount,
  resolveSpaceMountContext,
  spellSpaceDirectory,
} from '@contexts/space/application/resolveSpaceMountContext'
import { resolveSpaceWorkingDirectory } from '@contexts/space/application/resolveSpaceWorkingDirectory'
import type { ListMountsResult, MountDto } from '@shared/contracts/dto'
import type { WorkspaceSpaceState } from '../../../types'

// The canvas mount facade: Space creation picks the containing mount with the same domain
// normalisation the launch context uses, instead of a parallel picker.
export { isSameComparablePath, resolveBestMount, resolveSpaceMountContext, spellSpaceDirectory }

function resolveControlSurfaceInvoke():
  | (<TResult>(request: {
      kind: 'query' | 'command'
      id: string
      payload: unknown
    }) => Promise<TResult>)
  | null {
  const controlSurfaceInvoke = (
    window as unknown as { opencoveApi?: { controlSurface?: { invoke?: unknown } } }
  ).opencoveApi?.controlSurface?.invoke

  return typeof controlSurfaceInvoke === 'function'
    ? (controlSurfaceInvoke as <TResult>(request: {
        kind: 'query' | 'command'
        id: string
        payload: unknown
      }) => Promise<TResult>)
    : null
}

export async function listProjectMounts(workspaceId: string): Promise<MountDto[] | null> {
  const normalizedWorkspaceId = typeof workspaceId === 'string' ? workspaceId.trim() : ''
  if (normalizedWorkspaceId.length === 0) {
    return null
  }

  const invoke = resolveControlSurfaceInvoke()
  if (!invoke) {
    return null
  }

  const result = await invoke<ListMountsResult>({
    kind: 'query',
    id: 'mount.list',
    payload: { projectId: normalizedWorkspaceId },
  })
  return result.mounts
}

/**
 * Writes the Spaces as a recipe over the Spaces the store holds when the recipe runs. The repair
 * resolves after `mount.list` answers, so the Spaces the caller read before the await are stale.
 */
type SpaceRepairCommitter = (
  recipe: (spaces: WorkspaceSpaceState[]) => WorkspaceSpaceState[],
) => void

function applySpaceMountRepair(options: {
  space: WorkspaceSpaceState | null
  repair: { targetMountId: string | null; directoryPath: string } | null
  commitSpaceRepair?: SpaceRepairCommitter
}): WorkspaceSpaceState | null {
  const { space, repair, commitSpaceRepair } = options
  if (!space || !repair) {
    return space
  }

  if (
    space.targetMountId === repair.targetMountId &&
    space.directoryPath === repair.directoryPath
  ) {
    return space
  }

  const repairFields = {
    targetMountId: repair.targetMountId,
    directoryPath: repair.directoryPath,
  }
  if (!commitSpaceRepair) {
    return { ...space, ...repairFields }
  }

  let written = null as WorkspaceSpaceState | null
  commitSpaceRepair(spaces => {
    const index = spaces.findIndex(candidate => candidate.id === space.id)
    if (index < 0) {
      return spaces
    }
    // The repair was computed from `space`, before `mount.list` answered. A Space whose directory or
    // mount changed meanwhile is newer than the repair: it is left as it is.
    const stored = spaces[index]
    if (
      stored.directoryPath !== space.directoryPath ||
      (stored.targetMountId ?? null) !== (space.targetMountId ?? null)
    ) {
      return spaces
    }
    const patched = { ...spaces[index], ...repairFields }
    written = patched
    return spaces.map((candidate, candidateIndex) =>
      candidateIndex === index ? patched : candidate,
    )
  })

  // When the store no longer holds the Space nothing is written, but the launch still runs in the
  // repaired mount, so the Space it goes on with carries the repair.
  return written ?? { ...space, ...repairFields }
}

export async function resolveSpaceMountLaunchContext(options: {
  workspaceId: string
  workspacePath: string
  space: WorkspaceSpaceState | null
  commitSpaceRepair?: SpaceRepairCommitter
  fallbackToFirstMount?: boolean
}): Promise<{
  space: WorkspaceSpaceState | null
  mount: MountDto | null
  mountId: string | null
  workingDirectory: string
  /** False when a remote mount's Space directory is outside its root: refuse, never launch. */
  withinMount: boolean
  /** False when `mount.list` was not asked or not available: no mount then means no answer. */
  mountsListed: boolean
}> {
  const normalizedWorkspacePath =
    typeof options.workspacePath === 'string' ? options.workspacePath : ''
  const fallbackWorkingDirectory = resolveSpaceWorkingDirectory(
    options.space,
    normalizedWorkspacePath,
  )
  const normalizedWorkspaceId =
    typeof options.workspaceId === 'string' ? options.workspaceId.trim() : ''
  const shouldQueryMounts =
    normalizedWorkspaceId.length > 0 &&
    (options.space !== null || options.fallbackToFirstMount === true)

  if (!shouldQueryMounts) {
    return {
      space: options.space,
      mount: null,
      mountId: null,
      workingDirectory: fallbackWorkingDirectory,
      mountsListed: false,
      withinMount: true,
    }
  }

  const mounts = await listProjectMounts(normalizedWorkspaceId)
  if (!mounts) {
    if (options.fallbackToFirstMount === true) {
      throw new Error('Control surface unavailable while resolving mounts.')
    }

    return {
      space: options.space,
      mount: null,
      mountId: null,
      workingDirectory: fallbackWorkingDirectory,
      mountsListed: false,
      withinMount: true,
    }
  }

  if (options.fallbackToFirstMount === true && options.space === null && mounts.length === 0) {
    throw new Error('No default mount available for this project.')
  }

  const resolved = resolveSpaceMountContext({
    space: options.space,
    workspacePath: normalizedWorkspacePath,
    mounts,
    fallbackToFirstMount: options.fallbackToFirstMount,
  })
  const repairedSpace = applySpaceMountRepair({
    space: options.space,
    repair: resolved.repair,
    commitSpaceRepair: options.commitSpaceRepair,
  })

  return {
    space: repairedSpace,
    mount: resolved.mount,
    mountId: resolved.mount?.mountId ?? null,
    workingDirectory: resolved.workingDirectory,
    mountsListed: true,
    withinMount: resolved.withinMount,
  }
}
