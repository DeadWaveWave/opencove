import { useEffect, useMemo, useRef, useState } from 'react'
import { useAppStore, type AppStoreState } from '../store/useAppStore'
import {
  commitCanvasDocument,
  isSameComparablePath,
  publishProjectMounts,
  repairPlaceholderExpectations,
  repairWorkspaceSpaces,
  resolveSpaceMountContext,
  spellSpaceDirectory,
} from '@contexts/workspace/presentation/renderer'
import type {
  WorkspaceSpaceState,
  WorkspaceState,
} from '@contexts/workspace/presentation/renderer/types'
import type { CreateMountResult, ListMountsResult } from '@shared/contracts/dto'
import { isAllocateProjectPlaceholderPath } from '@shared/utils/projectPlaceholderPath'
import { isAbsolutePath } from '../utils/pathHelpers'
import { notifyTopologyChanged } from '../utils/topologyEvents'

async function delay(ms: number): Promise<void> {
  await new Promise<void>(resolve => {
    window.setTimeout(resolve, ms)
  })
}

async function retryUntil<T>(options: {
  timeoutMs: number
  intervalMs: number
  isCancelled: () => boolean
  fn: () => Promise<T>
}): Promise<T | null> {
  const startedAt = Date.now()

  const attempt = async (): Promise<T | null> => {
    if (options.isCancelled()) {
      return null
    }

    if (Date.now() - startedAt >= options.timeoutMs) {
      return null
    }

    try {
      return await options.fn()
    } catch {
      await delay(options.intervalMs)
      return await attempt()
    }
  }

  return await attempt()
}

async function waitForControlSurfaceReady(options?: { timeoutMs?: number }): Promise<boolean> {
  const invoke = (window as unknown as { opencoveApi?: { controlSurface?: { invoke?: unknown } } })
    .opencoveApi?.controlSurface?.invoke

  if (typeof invoke !== 'function') {
    return false
  }

  const timeoutMs = options?.timeoutMs ?? 15_000
  const startedAt = Date.now()
  const poll = async (): Promise<boolean> => {
    if (Date.now() - startedAt >= timeoutMs) {
      return false
    }

    try {
      await window.opencoveApi.controlSurface.invoke({
        kind: 'query',
        id: 'system.ping',
        payload: null,
      })
      return true
    } catch {
      await delay(250)
      return await poll()
    }
  }

  return await poll()
}

/**
 * The binding of a Space under the one mount invariant (the domain resolver): the mount whose root
 * contains the directory, no mount when none does, and a remote binding is kept. A Space with no
 * directory, or whose directory is the placeholder root of a project not yet allocated, is bound to
 * the first mount and takes its root as the directory.
 */
function repairSpaceBinding(options: {
  space: WorkspaceSpaceState
  rootPath: string
  mounts: ListMountsResult['mounts']
  placeholderPath: boolean
}): WorkspaceSpaceState {
  const { space, rootPath, mounts, placeholderPath } = options
  const currentMountId = space.targetMountId?.trim() ?? ''
  const hasDirectory = space.directoryPath.trim().length > 0
  const takesMountRoot =
    !hasDirectory || (placeholderPath && isSameComparablePath(space.directoryPath, rootPath))
  if (
    !hasDirectory &&
    currentMountId.length > 0 &&
    mounts.some(mount => mount.mountId === currentMountId) &&
    !placeholderPath
  ) {
    return space
  }

  const resolved = resolveSpaceMountContext({
    space: { ...space, directoryPath: takesMountRoot ? '' : space.directoryPath },
    workspacePath: rootPath,
    mounts,
    fallbackToFirstMount: takesMountRoot,
  })
  const targetMountId = resolved.mount?.mountId ?? null
  // A directory that differs from the root only in letter case, or that names a Worker's root by its
  // real path, is written back in the root's own spelling (#894, #995): the one place the rebase is
  // persisted besides a launch's repair.
  const spelledDirectory = resolved.mount
    ? spellSpaceDirectory(resolved.mount, space.directoryPath)
    : null
  const directoryPath = takesMountRoot
    ? (resolved.mount?.rootPath ?? space.directoryPath)
    : spelledDirectory !== null && spelledDirectory === resolved.workingDirectory
      ? spelledDirectory
      : space.directoryPath
  if (targetMountId === (space.targetMountId ?? null) && directoryPath === space.directoryPath) {
    return space
  }

  return { ...space, targetMountId, directoryPath }
}

/**
 * A repair is computed from the documents as they were when it started, and it runs for a while.
 * The repair only fills a Space's mount and directory, so it is applied to the Spaces as they are
 * now: a Space that was edited meanwhile, or a project that is gone, keeps what it has.
 */
function rebaseRepairedSpaces(
  started: readonly WorkspaceState[],
  repaired: ReadonlyMap<string, WorkspaceSpaceState[]>,
): { rebased: Map<string, WorkspaceSpaceState[]>; needsAnotherRun: boolean } {
  const current = useAppStore.getState().workspaces
  const rebased = new Map<string, WorkspaceSpaceState[]>()
  // Set when a Space with no mount was left alone because it changed or arrived meanwhile: the
  // next run sees it as it is now. A Space the user gave a mount meanwhile is not one.
  let needsAnotherRun = false
  for (const before of started) {
    const now = current.find(workspace => workspace.id === before.id)
    if (!now) {
      continue
    }
    const repairedSpaces = repaired.get(before.id) ?? []
    let didRepair = false
    const spaces = now.spaces.map(space => {
      const startedSpace = before.spaces.find(candidate => candidate.id === space.id)
      const repairedSpace = repairedSpaces.find(candidate => candidate.id === space.id)
      if (!startedSpace) {
        needsAnotherRun ||= !space.targetMountId
        return space
      }
      if (!repairedSpace || repairedSpace === startedSpace) {
        return space
      }
      if (
        space.targetMountId !== startedSpace.targetMountId ||
        space.directoryPath !== startedSpace.directoryPath
      ) {
        needsAnotherRun ||= !space.targetMountId
        return space
      }
      didRepair = true
      return {
        ...space,
        targetMountId: repairedSpace.targetMountId,
        directoryPath: repairedSpace.directoryPath,
      }
    })
    if (didRepair) {
      rebased.set(before.id, spaces)
    }
  }
  return { rebased, needsAnotherRun }
}

// The list of projects, as the key a repair is run for: it changes when a project is added,
// removed or reordered, not when a document inside one is written.
function selectWorkspaceIdKey(state: AppStoreState): string {
  return state.workspaces.map(workspace => workspace.id).join('|')
}

export function useWorkspaceMountRepair({
  enabled,
  requestPersistFlush,
}: {
  enabled: boolean
  requestPersistFlush?: () => void
}): void {
  const [topologyRevision, setTopologyRevision] = useState(0)
  const [repairKick, setRepairKick] = useState(0)

  useEffect(() => {
    const handler = () => {
      setTopologyRevision(previous => previous + 1)
    }

    window.addEventListener('opencove:topology-changed', handler)
    return () => {
      window.removeEventListener('opencove:topology-changed', handler)
    }
  }, [])

  const workspaceKey = useAppStore(selectWorkspaceIdKey)
  const repairKey = useMemo(
    () => `${workspaceKey}::${String(topologyRevision)}::${String(repairKick)}`,
    [repairKick, topologyRevision, workspaceKey],
  )
  const lastRepairedKeyRef = useRef<string | null>(null)
  const runningRef = useRef(false)
  const runningKeyRef = useRef<string | null>(null)
  const rerunRequestedRef = useRef(false)
  const retryStopRef = useRef<(() => void) | null>(null)
  useEffect(() => () => retryStopRef.current?.(), [])

  useEffect(() => {
    if (!enabled) {
      return
    }

    if (runningRef.current) {
      if (runningKeyRef.current !== repairKey) {
        rerunRequestedRef.current = true
      }
      return
    }

    if (lastRepairedKeyRef.current === repairKey) {
      return
    }

    const controlSurfaceInvoke = (
      window as unknown as { opencoveApi?: { controlSurface?: { invoke?: unknown } } }
    ).opencoveApi?.controlSurface?.invoke

    if (typeof controlSurfaceInvoke !== 'function') {
      return
    }

    retryStopRef.current?.()
    retryStopRef.current = null
    const runKey = repairKey
    const workspaces = useAppStore.getState().workspaces
    runningRef.current = true
    runningKeyRef.current = runKey
    let cancelled = false
    let repairCompleted = false
    let runAgain = false

    void (async () => {
      const ready = await waitForControlSurfaceReady({ timeoutMs: 60_000 })
      if (!ready || cancelled) {
        return
      }

      let didCreateMount = false
      const repairedSpacesByWorkspaceId = new Map<string, WorkspaceSpaceState[]>()
      const placeholderProjects: Parameters<typeof repairPlaceholderExpectations>[1][] = []

      await workspaces.reduce<Promise<void>>((acc, workspace) => {
        return acc.then(async () => {
          if (cancelled) {
            return
          }

          const rootPath = workspace.path.trim()
          if (rootPath.length === 0 || !isAbsolutePath(rootPath)) {
            return
          }

          let mountResult = await retryUntil<ListMountsResult>({
            timeoutMs: 30_000,
            intervalMs: 250,
            isCancelled: () => cancelled,
            fn: async () =>
              await window.opencoveApi.controlSurface.invoke<ListMountsResult>({
                kind: 'query',
                id: 'mount.list',
                payload: { projectId: workspace.id },
              }),
          })

          if (!mountResult || cancelled) {
            return
          }
          publishProjectMounts(workspace.id, mountResult.mounts)

          if (mountResult.mounts.length === 0) {
            if (isAllocateProjectPlaceholderPath(rootPath, workspace.id)) {
              return
            }

            const createdMountResult = await retryUntil<CreateMountResult>({
              timeoutMs: 30_000,
              intervalMs: 500,
              isCancelled: () => cancelled,
              fn: async () =>
                await window.opencoveApi.controlSurface.invoke<CreateMountResult>({
                  kind: 'command',
                  id: 'mount.create',
                  payload: {
                    projectId: workspace.id,
                    endpointId: 'local',
                    rootPath,
                    name: workspace.name.trim().length > 0 ? workspace.name.trim() : null,
                    // No click happened here: the mount is repaired, the root is not approved.
                    approve: false,
                  },
                }),
            })

            if (!createdMountResult) {
              return
            }

            didCreateMount = true
            mountResult = { projectId: workspace.id, mounts: [createdMountResult.mount] }
          }

          if (mountResult.mounts.length === 0) {
            return
          }

          const placeholderPath = isAllocateProjectPlaceholderPath(rootPath, workspace.id)
          if (placeholderPath) {
            placeholderProjects.push({
              projectId: workspace.id,
              workspacePath: workspace.path,
              mounts: mountResult.mounts,
            })
          }
          const repairedSpaces = workspace.spaces.map(space =>
            repairSpaceBinding({ space, rootPath, mounts: mountResult.mounts, placeholderPath }),
          )

          const didRepairSpaces = repairedSpaces.some(
            (space, index) => space !== workspace.spaces[index],
          )
          if (didRepairSpaces) {
            repairedSpacesByWorkspaceId.set(workspace.id, repairedSpaces)
          }
        })
      }, Promise.resolve())

      if (!cancelled && didCreateMount) {
        notifyTopologyChanged()
      }

      if (!cancelled) {
        const { rebased, needsAnotherRun } = rebaseRepairedSpaces(
          workspaces,
          repairedSpacesByWorkspaceId,
        )
        if (rebased.size > 0) {
          repairWorkspaceSpaces(rebased)
        }
        // Computed on the documents as they are now, after the Spaces took their directories.
        const repairedProjects = placeholderProjects.filter(
          project =>
            commitCanvasDocument(project.projectId, document =>
              repairPlaceholderExpectations(document, project),
            ).status === 'applied',
        )
        if (rebased.size > 0 || repairedProjects.length > 0) {
          requestPersistFlush?.()
        }
        runAgain = needsAnotherRun
      }

      repairCompleted = true
    })()
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled && repairCompleted && !runAgain) {
          lastRepairedKeyRef.current = runKey
        }
        runningRef.current = false
        runningKeyRef.current = null

        if (!cancelled && (rerunRequestedRef.current || runAgain)) {
          rerunRequestedRef.current = false
          setRepairKick(previous => previous + 1)
        } else if (!cancelled && !repairCompleted) {
          // A run that did not finish (the control surface was not ready, or it threw) tries
          // again on the next write to the documents, as it did when every write restarted it.
          retryStopRef.current?.()
          const stop = useAppStore.subscribe((state, previous) => {
            if (state.workspaces !== previous.workspaces) {
              stop()
              retryStopRef.current = null
              setRepairKick(count => count + 1)
            }
          })
          retryStopRef.current = stop
        }
      })

    return () => {
      cancelled = true
      runningRef.current = false
      runningKeyRef.current = null
    }
  }, [enabled, repairKey, requestPersistFlush])
}
