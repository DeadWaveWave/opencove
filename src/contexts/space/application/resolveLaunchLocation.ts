import type { MountDto } from '@shared/contracts/dto'
import type { NodeWorkerBinding } from '@shared/types/nodeWorkerBinding'
import { isSameScopePath, spellWithinMount } from '@shared/utils/mountPathScope'
import { isAllocateProjectPlaceholderPath } from '@shared/utils/projectPlaceholderPath'
import {
  resolveBestMount,
  resolveSpaceMountContext,
  type SpaceMountContextLike,
} from './resolveSpaceMountContext'
import { resolveRootCanvasDirectory } from './rootCanvasDirectory'

export interface LaunchRequest {
  projectId: string
  workspacePath: string
  /** The locations of the project, the default first. */
  mounts: MountDto[]
  /** The Space the window is in, `null` on the root canvas. */
  space: SpaceMountContextLike | null
  /** What a window that ran before records; `null` for a new one, which has no folder of its own. */
  previousRun: { directory: string; workerBinding?: NodeWorkerBinding | null } | null
}

export type LaunchRefusal =
  | 'space_outside_worker_mount'
  | 'directory_outside_worker_mount'
  | 'directory_outside_local_mount'
  | 'no_default_location'

export type LaunchLocation =
  | {
      status: 'located'
      /** `null`: this computer, outside every location. */
      mount: MountDto | null
      workingDirectory: string
      /** What the stored Space should say; the caller writes it. */
      repair: { targetMountId: string | null; directoryPath: string } | null
    }
  | { status: 'refused'; reason: LaunchRefusal }

type Repair = Extract<LaunchLocation, { status: 'located' }>['repair']

const refuse = (reason: LaunchRefusal): LaunchLocation => ({ status: 'refused', reason })

const locate = (
  mount: MountDto | null,
  workingDirectory: string,
  repair: Repair = null,
): LaunchLocation => ({ status: 'located', mount, workingDirectory, repair })

/** The one of these locations that holds the directory, the recorded one before any other. */
function locateIn(
  mounts: MountDto[],
  directory: string,
  recordedMountId: string | null,
): LaunchLocation | null {
  const holders = mounts.filter(mount => spellWithinMount(mount, directory) !== null)
  const mount =
    holders.find(({ mountId }) => mountId === recordedMountId) ??
    resolveBestMount(holders, directory) ??
    holders[0]
  return mount ? locate(mount, spellWithinMount(mount, directory)!) : null
}

/**
 * Where a session starts: the one rule for a new window, a reload, a resume and a restore, in the
 * app and on the Worker. It only decides; the caller asks for the locations before, and ends a
 * running session after.
 *
 * - A new window starts in the folder of its Space, or in the default location on the root canvas.
 *   A project without a known location has only its own folder.
 * - A window that ran before keeps its folder and its computer: another default location, or one
 *   with the same path on another computer, does not move it. A folder that the location does not
 *   hold is refused, and what ran on a Worker never starts on this computer.
 */
export function resolveLaunchLocation(request: LaunchRequest): LaunchLocation {
  const { projectId, workspacePath, mounts, space, previousRun } = request
  const hasOwnFolder = !isAllocateProjectPlaceholderPath(workspacePath, projectId)
  const runsHere = hasOwnFolder || mounts.some(mount => mount.endpointId === 'local')
  // The metadata folder of a project without a local folder is nobody's folder (#981).
  const folderOf = (directory: string | undefined): string | null =>
    directory?.trim() && (hasOwnFolder || !isSameScopePath(directory, workspacePath))
      ? directory.trim()
      : null

  const directory = folderOf(previousRun?.directory)
  // A session of a project without a local folder starts in one of its locations and records it.
  // "Local, in no location" is what the reload of a root window wrote before it asked for them.
  const recorded =
    previousRun?.workerBinding &&
    (hasOwnFolder ||
      previousRun.workerBinding.endpointId !== 'local' ||
      previousRun.workerBinding.mountId)
      ? previousRun.workerBinding
      : null
  const isRemote = recorded !== null && recorded.endpointId !== 'local'

  if (space) {
    const spaceDirectory = folderOf(space.directoryPath)
    const context = resolveSpaceMountContext({
      space: { ...space, directoryPath: spaceDirectory ?? '' },
      workspacePath,
      mounts,
      fallbackToFirstMount: spaceDirectory === null,
    })
    if (!context.withinMount) {
      return refuse('space_outside_worker_mount')
    }
    if (!context.mount && !runsHere) {
      return refuse(mounts.length > 0 ? 'space_outside_worker_mount' : 'no_default_location')
    }
    if (directory === null) {
      return locate(context.mount, context.workingDirectory, context.repair)
    }
    if (context.mount) {
      const spelled = spellWithinMount(context.mount, directory)
      return spelled !== null
        ? locate(context.mount, spelled, context.repair)
        : refuse(
            context.mount.endpointId === 'local'
              ? 'directory_outside_local_mount'
              : 'directory_outside_worker_mount',
          )
    }
    return isRemote
      ? refuse('directory_outside_worker_mount')
      : locate(null, directory, context.repair)
  }

  if (directory === null) {
    const rootDirectory = resolveRootCanvasDirectory({ projectId, workspacePath, mounts })
    return rootDirectory === null
      ? refuse('no_default_location')
      : locate(mounts[0] ?? null, rootDirectory)
  }
  if (recorded) {
    // Recorded on this computer and in no location, it goes on like that: its route is what a
    // managed conversation is bound to.
    const located =
      isRemote || recorded.mountId
        ? locateIn(
            mounts.filter(mount => mount.endpointId === recorded.endpointId),
            directory,
            recorded.mountId,
          )
        : null
    return (
      located ?? (isRemote ? refuse('directory_outside_worker_mount') : locate(null, directory))
    )
  }
  const mount = resolveBestMount(mounts, directory)
  if (mount) {
    return locate(mount, spellWithinMount(mount, directory) ?? directory)
  }
  return runsHere ? locate(null, directory) : refuse('directory_outside_worker_mount')
}
