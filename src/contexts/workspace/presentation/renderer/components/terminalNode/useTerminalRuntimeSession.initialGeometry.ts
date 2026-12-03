import type { MutableRefObject } from 'react'
import type { FitAddon } from '@xterm/addon-fit'
import type { Terminal } from '@xterm/xterm'
import type {
  AttachTerminalResult,
  PresentationSnapshotTerminalResult,
  TerminalPtyGeometry,
} from '@shared/contracts/dto'
import type { AgentLaunchMode } from '../../types'
import { resolveInitialTerminalDimensions } from './initialDimensions'
import {
  commitInitialTerminalNodeGeometry,
  refreshTerminalNodeSize,
  type InitialTerminalNodeGeometryCommitResult,
} from './syncTerminalNodeSize'
import { resizeTerminalPreservingScrollState } from './effectiveDevicePixelRatio'
import type { CachedTerminalScreenState } from './screenStateCache'
import type { XtermSession } from './xtermSession'
import {
  isRestoredAgentRuntime,
  type TerminalHydrationBaselineSource,
} from './useTerminalRuntimeSession.support'
import {
  beginTerminalGeometryCommit,
  initializeTerminalGeometryCommitBaseline,
  markTerminalGeometryCommitSettled,
  markTerminalGeometryCommitFailed,
  isTerminalGeometryCommitCurrent,
  applyTerminalGeometryMutation,
} from './terminalGeometryCoordinator'

type PtySize = { cols: number; rows: number }

export function shouldPreferMeasuredInitialGeometryCommit({
  kind,
  isLiveSessionReattach,
  suppressPtyResize,
  terminalClientResetVersion = 0,
  agentResumeSessionIdVerified = false,
  agentLaunchMode = null,
}: {
  kind: 'terminal' | 'agent' | string
  isLiveSessionReattach: boolean
  suppressPtyResize: boolean
  terminalClientResetVersion?: number
  agentResumeSessionIdVerified?: boolean
  agentLaunchMode?: AgentLaunchMode | null
}): boolean {
  if (suppressPtyResize || terminalClientResetVersion > 0) {
    return false
  }

  if (
    kind === 'agent' &&
    !isLiveSessionReattach &&
    isRestoredAgentRuntime({ kind, agentResumeSessionIdVerified, agentLaunchMode })
  ) {
    return false
  }

  // Launch/restore geometry is a hydration baseline, not a measurement of this mounted frame.
  return kind === 'terminal' || kind === 'agent'
}

function applyCanonicalGeometryLocally({
  terminalRef,
  containerRef,
  isPointerResizingRef,
  geometry,
  revision,
}: {
  terminalRef: MutableRefObject<Terminal | null>
  containerRef: MutableRefObject<HTMLElement | null>
  isPointerResizingRef: MutableRefObject<boolean>
  geometry: PtySize
  revision?: number | null
}): void {
  const terminal = terminalRef.current
  if (!terminal) {
    return
  }

  applyTerminalGeometryMutation(
    terminal,
    () => {
      if (terminal.cols !== geometry.cols || terminal.rows !== geometry.rows) {
        resizeTerminalPreservingScrollState(terminal, geometry.cols, geometry.rows)
      }
      refreshTerminalNodeSize({ terminalRef, containerRef, isPointerResizingRef })
    },
    revision,
  )
}

export function resolveRuntimeInitialTerminalDimensions({
  initialTerminalGeometry,
  cachedScreenState,
  lastCommittedPtySizeRef,
}: {
  initialTerminalGeometry: TerminalPtyGeometry | null
  cachedScreenState: CachedTerminalScreenState | null
  lastCommittedPtySizeRef: MutableRefObject<PtySize | null>
}): PtySize | null {
  const canonicalInitialDimensions = resolveInitialTerminalDimensions(initialTerminalGeometry)
  if (canonicalInitialDimensions) {
    lastCommittedPtySizeRef.current = canonicalInitialDimensions
    return canonicalInitialDimensions
  }

  return resolveInitialTerminalDimensions(cachedScreenState)
}

export function createRuntimeInitialGeometryCommitter({
  terminalRef,
  fitAddonRef,
  containerRef,
  isPointerResizingRef,
  lastCommittedPtySizeRef,
  sessionId,
  canonicalInitialGeometry,
  allowMeasuredResizeCommit = true,
  preferMeasuredGeometryCommit = false,
  isCurrent = () => true,
}: {
  terminalRef: MutableRefObject<Terminal | null>
  fitAddonRef: MutableRefObject<FitAddon | null>
  containerRef: MutableRefObject<HTMLElement | null>
  isPointerResizingRef: MutableRefObject<boolean>
  lastCommittedPtySizeRef: MutableRefObject<PtySize | null>
  sessionId: string
  canonicalInitialGeometry?: PtySize | null
  allowMeasuredResizeCommit?: boolean
  preferMeasuredGeometryCommit?: boolean
  isCurrent?: () => boolean
}) {
  return async (
    baselineSnapshot: PresentationSnapshotTerminalResult | null,
    attached?: AttachTerminalResult,
  ) => {
    const canonicalGeometry = baselineSnapshot
      ? { cols: baselineSnapshot.cols, rows: baselineSnapshot.rows }
      : (canonicalInitialGeometry ?? null)
    const canonicalGeometryRevision = baselineSnapshot?.geometryRevision ?? null

    const terminal = terminalRef.current
    if (terminal) {
      initializeTerminalGeometryCommitBaseline(terminal, {
        geometryRevision: baselineSnapshot?.geometryRevision,
        authority: attached?.authority,
      })
    }
    const shouldMeasure = preferMeasuredGeometryCommit && attached?.authority.role !== 'viewer'

    if (attached?.authority.role === 'viewer' && !canonicalGeometry) {
      return null
    }

    if (canonicalGeometry && !shouldMeasure) {
      lastCommittedPtySizeRef.current = canonicalGeometry
      applyCanonicalGeometryLocally({
        terminalRef,
        containerRef,
        isPointerResizingRef,
        geometry: canonicalGeometry,
        revision: canonicalGeometryRevision,
      })
      return { ...canonicalGeometry, changed: false, geometryRevision: canonicalGeometryRevision }
    }

    if (!allowMeasuredResizeCommit) {
      if (!canonicalGeometry) {
        return null
      }

      lastCommittedPtySizeRef.current = canonicalGeometry
      applyCanonicalGeometryLocally({
        terminalRef,
        containerRef,
        isPointerResizingRef,
        geometry: canonicalGeometry,
        revision: canonicalGeometryRevision,
      })
      return { ...canonicalGeometry, changed: false, geometryRevision: canonicalGeometryRevision }
    }

    if (canonicalGeometry) {
      lastCommittedPtySizeRef.current = canonicalGeometry
    }

    const geometryRevision = terminal ? beginTerminalGeometryCommit(terminal) : null
    let measuredGeometry: InitialTerminalNodeGeometryCommitResult | null = null
    try {
      measuredGeometry = await commitInitialTerminalNodeGeometry({
        terminalRef,
        fitAddonRef,
        containerRef,
        isPointerResizingRef,
        lastCommittedPtySizeRef,
        sessionId,
        reason: 'frame_commit',
        geometryRevision,
        shouldCommit: () => isCurrent() && terminalRef.current === terminal,
      })
    } catch (error) {
      if (
        !isCurrent() ||
        terminalRef.current !== terminal ||
        (terminal &&
          geometryRevision !== null &&
          !isTerminalGeometryCommitCurrent(terminal, geometryRevision))
      ) {
        if (terminal && geometryRevision !== null) {
          markTerminalGeometryCommitSettled(terminal, geometryRevision)
        }
        return null
      }
      lastCommittedPtySizeRef.current = null
      if (terminal && geometryRevision !== null) {
        markTerminalGeometryCommitFailed(terminal, geometryRevision, {
          reason: 'frame_commit',
          error,
        })
      }
      return null
    }

    if (
      !isCurrent() ||
      terminalRef.current !== terminal ||
      (terminal &&
        geometryRevision !== null &&
        !isTerminalGeometryCommitCurrent(terminal, geometryRevision))
    ) {
      if (terminal && geometryRevision !== null) {
        markTerminalGeometryCommitSettled(terminal, geometryRevision)
      }
      return null
    }

    if (measuredGeometry) {
      if (terminal && geometryRevision !== null) {
        markTerminalGeometryCommitSettled(terminal, geometryRevision)
      }
      return measuredGeometry
    }

    if (terminal && geometryRevision !== null) {
      markTerminalGeometryCommitSettled(terminal, geometryRevision)
    }

    if (!canonicalGeometry) {
      return null
    }

    lastCommittedPtySizeRef.current = canonicalGeometry
    applyCanonicalGeometryLocally({
      terminalRef,
      containerRef,
      isPointerResizingRef,
      geometry: canonicalGeometry,
      revision: canonicalGeometryRevision,
    })
    return { ...canonicalGeometry, changed: false, geometryRevision: canonicalGeometryRevision }
  }
}

export function resolveRuntimeHydrationBaselineSource({
  preservedSession,
  cachedScreenState,
  rendererBaselineSnapshot,
}: {
  preservedSession: XtermSession | null
  cachedScreenState: CachedTerminalScreenState | null
  rendererBaselineSnapshot: string
}): TerminalHydrationBaselineSource {
  return preservedSession !== null ||
    cachedScreenState?.serialized.length ||
    rendererBaselineSnapshot.trim().length > 0
    ? 'placeholder_snapshot'
    : 'empty'
}
