import React from 'react'
import type { WorkspaceSpaceState } from '../../../types'
import { resolveSpaceMountLaunchContext } from '../hooks/spaceMountLaunchContext'

type ResolvedExplorerMountBinding = {
  status: 'ready'
  /** Null: the Space has no mount, so the explorer reads the local filesystem (approval-gated). */
  mountId: string | null
  /**
   * A Worker mount: its folders are not the local disk's, and nothing here can approve them. Null
   * when the mounts could not be listed and the Space stores a mount id: not known.
   */
  remoteMount: boolean | null
  /** The directory and the stored mount id of the Space this binding was resolved for. */
  forDirectoryPath: string
  forTargetMountId: string | null
}

export type ExplorerMountBinding = { status: 'resolving' } | ResolvedExplorerMountBinding

type SpaceRepairCommitter = (
  recipe: (spaces: WorkspaceSpaceState[]) => WorkspaceSpaceState[],
) => void

const normalizeMountId = (value: string | null | undefined): string | null => value?.trim() || null

/**
 * The mount an explorer reads through. It is the binding the one domain resolver gives the Space,
 * not the id the Space happens to store: a Space that arrived after startup (a sync, a CLI
 * worktree) whose directory is outside its mount heals here, written through `commitSpaceRepair`
 * once per resolution. When the mounts cannot be listed the stored id is used, as before.
 *
 * A binding belongs to the directory and mount id it was resolved for, taken from the repaired
 * Space, so the store write of its own heal already matches it. When the Space has other values
 * (a worktree switch, a CLI worktree.create, a sync while the explorer is open) the binding is
 * reported as resolving and resolved again: the explorer never reads through a binding that was
 * resolved for something else.
 */
export function useExplorerMountBinding({
  workspaceId,
  workspacePath,
  space,
  commitSpaceRepair,
}: {
  workspaceId: string
  workspacePath: string
  space: WorkspaceSpaceState
  commitSpaceRepair: SpaceRepairCommitter
}): { binding: ExplorerMountBinding; rebind: () => void } {
  const [resolved, setResolved] = React.useState<ExplorerMountBinding>({ status: 'resolving' })
  const [resolution, setResolution] = React.useState(0)
  const latest = React.useRef({ space, commitSpaceRepair, resolved })
  latest.current = { space, commitSpaceRepair, resolved }
  const spaceId = space.id
  const { directoryPath } = space
  const targetMountId = normalizeMountId(space.targetMountId)

  const isCurrent =
    resolved.status === 'ready' &&
    resolved.forDirectoryPath === directoryPath &&
    resolved.forTargetMountId === targetMountId

  React.useEffect(() => {
    const { space: current, commitSpaceRepair: commit, resolved: previous } = latest.current
    // Its own heal changed the Space to what the binding was resolved for: nothing to resolve.
    if (
      previous.status === 'ready' &&
      previous.forDirectoryPath === current.directoryPath &&
      previous.forTargetMountId === normalizeMountId(current.targetMountId)
    ) {
      return undefined
    }
    let cancelled = false
    const stored = normalizeMountId(current.targetMountId)
    void (async () => {
      let next: ResolvedExplorerMountBinding
      try {
        const result = await resolveSpaceMountLaunchContext({
          workspaceId,
          workspacePath,
          space: current,
          commitSpaceRepair: commit,
          remote: 'keep',
        })
        next = result.mountsListed
          ? {
              status: 'ready',
              mountId: result.mountId,
              remoteMount: result.mount !== null && result.mount.endpointId !== 'local',
              forDirectoryPath: result.space?.directoryPath ?? current.directoryPath,
              forTargetMountId: normalizeMountId(result.space?.targetMountId),
            }
          : {
              status: 'ready',
              mountId: stored,
              remoteMount: stored === null ? false : null,
              forDirectoryPath: current.directoryPath,
              forTargetMountId: stored,
            }
      } catch {
        next = {
          status: 'ready',
          mountId: stored,
          remoteMount: stored === null ? false : null,
          forDirectoryPath: current.directoryPath,
          forTargetMountId: stored,
        }
      }
      if (!cancelled) {
        setResolved(next)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [resolution, spaceId, workspaceId, workspacePath, directoryPath, targetMountId])

  const rebind = React.useCallback(() => {
    setResolved({ status: 'resolving' })
    setResolution(previous => previous + 1)
  }, [])

  return { binding: isCurrent ? resolved : { status: 'resolving' }, rebind }
}
