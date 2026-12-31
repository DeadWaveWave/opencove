import {
  isSameComparablePath,
  resolveBestMount,
  resolveSpaceMountContext,
  spellSpaceDirectory,
} from '@contexts/space/application/resolveSpaceMountContext'
import { resolveLaunchLocation, type LaunchRequest } from '@contexts/space/application'
import { translate } from '@app/renderer/i18n'
import { createAppError } from '@shared/errors/appError'
import { createTerminalSpawnApplicationError } from '@shared/errors/terminalSpawnError'
import { isAllocateProjectPlaceholderPath } from '@shared/utils/projectPlaceholderPath'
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

function applySpaceMountRepair<TSpace extends WorkspaceSpaceState | null>(options: {
  space: TSpace
  repair: { targetMountId: string | null; directoryPath: string } | null
  commitSpaceRepair?: SpaceRepairCommitter
}): WorkspaceSpaceState | TSpace {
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

export interface WindowLaunchLocation {
  /** The Space as the launch goes on with it, its repair applied. */
  space: WorkspaceSpaceState | null
  mount: MountDto | null
  workingDirectory: string
}

/**
 * Where a session of the canvas starts, whichever window or action starts it (`resolveLaunchLocation`
 * has the rule). It asks for the locations once, and throws before anything started or ended: when
 * they could not be listed, and with the registry reason when the location refuses the folder.
 */
export async function resolveWindowLaunchLocation({
  workspaceId,
  workspacePath,
  space,
  previousRun,
  commitSpaceRepair,
}: {
  workspaceId: string
  workspacePath: string
  space: WorkspaceSpaceState | null
  previousRun: LaunchRequest['previousRun']
  commitSpaceRepair?: SpaceRepairCommitter
}): Promise<WindowLaunchLocation> {
  const mounts = await listProjectMounts(workspaceId)
  if (!mounts && isAllocateProjectPlaceholderPath(workspacePath, workspaceId)) {
    throw createAppError('worker.unavailable')
  }

  const location = resolveLaunchLocation({
    projectId: workspaceId.trim(),
    workspacePath,
    mounts: mounts ?? [],
    space,
    previousRun,
  })
  if (location.status === 'refused') {
    throw location.reason === 'no_default_location'
      ? new Error(translate('messages.projectHasNoMounts'))
      : createTerminalSpawnApplicationError(location.reason)
  }

  return {
    space: applySpaceMountRepair({ space, repair: location.repair, commitSpaceRepair }),
    mount: location.mount,
    workingDirectory: location.workingDirectory,
  }
}

/** The mount a Space's files are read through. A launch asks `resolveWindowLaunchLocation`. */
export async function resolveSpaceMountBinding(options: {
  workspaceId: string
  workspacePath: string
  space: WorkspaceSpaceState
  commitSpaceRepair?: SpaceRepairCommitter
}): Promise<{
  space: WorkspaceSpaceState
  mount: MountDto | null
  /** False when `mount.list` was not asked or not available: no mount then means no answer. */
  mountsListed: boolean
}> {
  const { space } = options
  const mounts = await listProjectMounts(options.workspaceId)
  if (!mounts) {
    return { space, mount: null, mountsListed: false }
  }

  const resolved = resolveSpaceMountContext({
    space,
    workspacePath: options.workspacePath,
    mounts,
  })
  return {
    space: applySpaceMountRepair({
      space,
      repair: resolved.repair,
      commitSpaceRepair: options.commitSpaceRepair,
    }),
    mount: resolved.mount,
    mountsListed: true,
  }
}
