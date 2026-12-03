import { useEffect, useMemo, useRef, useState } from 'react'
import { useAppStore, type AppStoreState } from '../store/useAppStore'
import { repairWorkspaceSpaces } from '@contexts/workspace/presentation/renderer'
import { recoverNodesAwaitingApproval } from './terminalPreparationRecovery'
import type {
  WorkspaceSpaceState,
  WorkspaceState,
} from '@contexts/workspace/presentation/renderer/types'
import type { CreateMountResult, ListMountsResult } from '@shared/contracts/dto'
import { isAbsolutePath, normalizeSlashes } from '../utils/pathHelpers'
import { isAllocateProjectPlaceholderPath } from '../utils/projectPlaceholderPath'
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

function normalizeComparablePath(value: string, options?: { lowercase?: boolean }): string {
  const normalized = normalizeSlashes(value.trim()).replace(/\/+$/, '')
  return options?.lowercase ? normalized.toLowerCase() : normalized
}

function isPathWithinRoot(
  rootPath: string,
  candidatePath: string,
  options?: { lowercase?: boolean },
) {
  const root = normalizeComparablePath(rootPath, options)
  const candidate = normalizeComparablePath(candidatePath, options)
  if (root.length === 0 || candidate.length === 0) {
    return false
  }

  if (root === candidate) {
    return true
  }

  if (!candidate.startsWith(root)) {
    return false
  }

  const boundary = candidate[root.length]
  return boundary === '/'
}

function resolveMountIdForSpace(options: {
  directoryPath: string
  mounts: ListMountsResult['mounts']
  lowercase?: boolean
}): string {
  if (options.mounts.length === 0) {
    return ''
  }

  const directoryPath = options.directoryPath.trim()
  if (directoryPath.length === 0) {
    return options.mounts[0].mountId
  }

  let best: { mountId: string; rootPathLength: number } | null = null
  for (const mount of options.mounts) {
    if (!isPathWithinRoot(mount.rootPath, directoryPath, { lowercase: options.lowercase })) {
      continue
    }

    const length = normalizeComparablePath(mount.rootPath, { lowercase: options.lowercase }).length
    if (!best || length > best.rootPathLength) {
      best = { mountId: mount.mountId, rootPathLength: length }
    }
  }

  return best?.mountId ?? options.mounts[0].mountId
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

      const lowercase = window.opencoveApi?.meta?.platform === 'win32'
      let didCreateMount = false
      const repairedSpacesByWorkspaceId = new Map<string, WorkspaceSpaceState[]>()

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

          if (!mountResult) {
            return
          }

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

          const mountIds = new Set(mountResult.mounts.map(mount => mount.mountId))
          const placeholderPath = isAllocateProjectPlaceholderPath(rootPath, workspace.id)

          const repairedSpaces = workspace.spaces.map(space => {
            const shouldRepairMount =
              !space.targetMountId || !mountIds.has(space.targetMountId.trim())

            if (!shouldRepairMount && !placeholderPath) {
              return space
            }

            const mountId = resolveMountIdForSpace({
              directoryPath: space.directoryPath,
              mounts: mountResult.mounts,
              lowercase,
            })

            let directoryPath = space.directoryPath
            if (directoryPath.trim().length === 0) {
              const mount = mountResult.mounts.find(item => item.mountId === mountId) ?? null
              directoryPath = mount?.rootPath ?? directoryPath
            } else if (
              placeholderPath &&
              normalizeComparablePath(directoryPath, { lowercase }) ===
                normalizeComparablePath(rootPath, { lowercase })
            ) {
              const mount = mountResult.mounts.find(item => item.mountId === mountId) ?? null
              directoryPath = mount?.rootPath ?? directoryPath
            }

            const nextTargetMountId = mountId.length > 0 ? mountId : (space.targetMountId ?? null)
            const normalizedTargetMountId =
              nextTargetMountId && nextTargetMountId.trim().length > 0
                ? nextTargetMountId.trim()
                : null

            if (
              normalizedTargetMountId === space.targetMountId &&
              directoryPath === space.directoryPath
            ) {
              return space
            }

            return {
              ...space,
              targetMountId: normalizedTargetMountId,
              directoryPath,
            }
          })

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
        // mount.create approved the project root: windows that could not start in it start now.
        void recoverNodesAwaitingApproval().catch(() => undefined)
      }

      if (!cancelled) {
        const { rebased, needsAnotherRun } = rebaseRepairedSpaces(
          workspaces,
          repairedSpacesByWorkspaceId,
        )
        if (rebased.size > 0) {
          repairWorkspaceSpaces(rebased)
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
