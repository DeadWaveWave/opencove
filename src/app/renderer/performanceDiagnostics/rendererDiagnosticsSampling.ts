import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toErrorMessage } from '@app/renderer/shell/utils/format'
import type { PerformanceDiagnosticsSnapshotResult } from '@shared/contracts/dto'
import { rendererDiagnosticsEngine } from './rendererDiagnosticsEngine'
import { useRendererDiagnostics } from './useRendererDiagnostics'

export interface RendererDomSnapshot {
  domNodeCount: number
  terminalNodeCount: number
  xtermInstanceCount: number
  terminalCanvasCount: number
  jsHeapUsedBytes: number | null
  jsHeapTotalBytes: number | null
}

export interface RendererFrameSnapshot {
  sampleCount: number
  frameP95Ms: number | null
  frameMaxMs: number | null
  longTaskCount: number
  longTaskTotalMs: number
}

export interface RendererMemoryTrendSnapshot {
  sampleCount: number
  durationMs: number
  baselineJsHeapUsedBytes: number | null
  currentJsHeapUsedBytes: number | null
  deltaJsHeapUsedBytes: number | null
  deltaPercent: number | null
  isGrowing: boolean
}

export interface PerformanceDiagnosticsSnapshotState {
  snapshot: PerformanceDiagnosticsSnapshotResult | null
  isLoading: boolean
  isRefreshing: boolean
  error: string | null
  refreshSnapshot: () => Promise<void>
}

export function usePerformanceDiagnosticsSnapshot({
  enabled,
  pollIntervalMs = null,
}: {
  enabled: boolean
  pollIntervalMs?: number | null
}): PerformanceDiagnosticsSnapshotState {
  const [snapshot, setSnapshot] = useState<PerformanceDiagnosticsSnapshotResult | null>(null)
  const snapshotRef = useRef<PerformanceDiagnosticsSnapshotResult | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mountedRef = useRef(true)
  const requestIdRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    snapshotRef.current = snapshot
  }, [snapshot])

  const refreshSnapshot = useCallback(async (): Promise<void> => {
    const requestId = requestIdRef.current + 1
    requestIdRef.current = requestId
    const hasSnapshot = snapshotRef.current !== null
    setIsLoading(!hasSnapshot)
    setIsRefreshing(hasSnapshot)
    setError(null)

    try {
      const nextSnapshot = await window.opencoveApi.performanceDiagnostics.getSnapshot()
      if (!mountedRef.current || requestId !== requestIdRef.current) {
        return
      }
      setSnapshot(nextSnapshot)
    } catch (nextError) {
      if (!mountedRef.current || requestId !== requestIdRef.current) {
        return
      }
      setError(toErrorMessage(nextError))
    } finally {
      if (mountedRef.current && requestId === requestIdRef.current) {
        setIsLoading(false)
        setIsRefreshing(false)
      }
    }
  }, [])

  useEffect(() => {
    if (!enabled) {
      return
    }

    void refreshSnapshot()
    if (pollIntervalMs === null) {
      return
    }

    const intervalId = window.setInterval(() => {
      void refreshSnapshot()
    }, pollIntervalMs)

    return () => {
      window.clearInterval(intervalId)
    }
  }, [enabled, pollIntervalMs, refreshSnapshot])

  return {
    snapshot,
    isLoading,
    isRefreshing,
    error,
    refreshSnapshot,
  }
}

/**
 * The renderer samples for a view that counts from when it opened. The shared engine counts long
 * tasks since the app started, so the hook keeps the counters it saw when it mounted and subtracts
 * them (read live from the engine: the published sample lags by up to a second); the frame ring is a rolling window either way.
 */
export function useRendererDiagnosticsSinceMount(): {
  dom: RendererDomSnapshot
  frames: RendererFrameSnapshot
  memoryTrend: RendererMemoryTrendSnapshot
} {
  const dom = useRendererDiagnostics(state => state.dom)
  const sharedFrames = useRendererDiagnostics(state => state.frames)
  const memoryTrend = useRendererDiagnostics(state => state.memoryTrend)
  const [baseline] = useState(() => {
    const { count, totalMs } = rendererDiagnosticsEngine.getLiveLongTasks()
    return { count, totalMs: Math.round(totalMs) }
  })
  const frames = useMemo(
    () => ({
      ...sharedFrames,
      longTaskCount: Math.max(0, sharedFrames.longTaskCount - baseline.count),
      longTaskTotalMs: Math.max(0, sharedFrames.longTaskTotalMs - baseline.totalMs),
    }),
    [baseline, sharedFrames],
  )
  return { dom, frames, memoryTrend }
}
