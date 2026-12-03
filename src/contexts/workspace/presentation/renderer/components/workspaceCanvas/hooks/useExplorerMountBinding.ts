import React from 'react'
import type { WorkspaceSpaceState } from '../../../types'
import { resolveSpaceMountLaunchContext } from './spaceMountLaunchContext'

export type ExplorerMountBinding =
  | { status: 'resolving' }
  | {
      status: 'ready'
      /** Null: the Space has no mount, so the explorer reads the local filesystem (approval-gated). */
      mountId: string | null
      /** A Worker mount: its folders are not the local disk's, and nothing here can approve them. */
      remoteMount: boolean
    }

type SpaceRepairCommitter = (
  recipe: (spaces: WorkspaceSpaceState[]) => WorkspaceSpaceState[],
) => void

/**
 * The mount an explorer reads through. It is the binding the one domain resolver gives the Space,
 * not the id the Space happens to store: a Space that arrived after startup (a sync, a CLI
 * worktree) whose directory is outside its mount heals here, written through `commitSpaceRepair`
 * once per resolution. When the mounts cannot be listed the stored id is used, as before.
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
  const [binding, setBinding] = React.useState<ExplorerMountBinding>({ status: 'resolving' })
  const [resolution, setResolution] = React.useState(0)
  const latest = React.useRef({ space, commitSpaceRepair })
  latest.current = { space, commitSpaceRepair }
  const spaceId = space.id

  React.useEffect(() => {
    let cancelled = false
    const { space: current, commitSpaceRepair: commit } = latest.current
    const stored = current.targetMountId?.trim() || null
    void (async () => {
      let next: ExplorerMountBinding
      try {
        const resolved = await resolveSpaceMountLaunchContext({
          workspaceId,
          workspacePath,
          space: current,
          commitSpaceRepair: commit,
          remote: 'keep',
        })
        next = resolved.mountsListed
          ? {
              status: 'ready',
              mountId: resolved.mountId,
              remoteMount: resolved.mount !== null && resolved.mount.endpointId !== 'local',
            }
          : { status: 'ready', mountId: stored, remoteMount: false }
      } catch {
        next = { status: 'ready', mountId: stored, remoteMount: false }
      }
      if (!cancelled) {
        setBinding(next)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [resolution, spaceId, workspaceId, workspacePath])

  const rebind = React.useCallback(() => {
    setBinding({ status: 'resolving' })
    setResolution(previous => previous + 1)
  }, [])

  return { binding, rebind }
}
