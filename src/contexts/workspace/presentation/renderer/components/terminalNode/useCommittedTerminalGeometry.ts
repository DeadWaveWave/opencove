import { useCallback, useRef, type MutableRefObject } from 'react'
import type { FitAddon } from '@xterm/addon-fit'
import type { Terminal } from '@xterm/xterm'
import type { TerminalGeometryCommitReason } from '@shared/contracts/dto'
import {
  commitSettledTerminalNodeGeometry,
  fitTerminalNodeToMeasuredSize,
  refreshTerminalNodeSize,
} from './syncTerminalNodeSize'
import {
  beginTerminalGeometryCommit,
  isTerminalGeometryCommitCurrent,
  markTerminalGeometryCommitSettled,
  markTerminalGeometryCommitFailed,
  isTerminalGeometryAttachPending,
  waitForTerminalGeometryAttach,
} from './terminalGeometryCoordinator'
import { logTerminalGeometryDiagnostics } from './terminalGeometryDiagnostics'

type PtySize = { cols: number; rows: number }

type CommittedTerminalGeometryParams = {
  terminalRef: MutableRefObject<Terminal | null>
  fitAddonRef: MutableRefObject<FitAddon | null>
  containerRef: MutableRefObject<HTMLElement | null>
  isPointerResizingRef: MutableRefObject<boolean>
  lastCommittedPtySizeRef: MutableRefObject<PtySize | null>
  suppressPtyResizeRef: MutableRefObject<boolean>
  latestSessionIdRef: MutableRefObject<string>
  sessionId: string
  scheduleWebglCanvasTransformCleanup: () => void
}

export type CommitTerminalGeometryReason = Extract<
  TerminalGeometryCommitReason,
  'frame_commit' | 'appearance_commit'
>

export async function commitTerminalGeometryForCurrentSession(
  {
    terminalRef,
    fitAddonRef,
    containerRef,
    isPointerResizingRef,
    lastCommittedPtySizeRef,
    suppressPtyResizeRef,
    latestSessionIdRef,
    sessionId,
    scheduleWebglCanvasTransformCleanup,
  }: CommittedTerminalGeometryParams,
  reason: CommitTerminalGeometryReason,
  onAttachSettled?: () => void,
): Promise<void> {
  const terminal = terminalRef.current
  if (sessionId.trim().length === 0) {
    fitTerminalNodeToMeasuredSize({
      terminalRef,
      fitAddonRef,
      containerRef,
      isPointerResizingRef,
    })
    return
  }

  if (suppressPtyResizeRef.current) {
    refreshTerminalNodeSize({
      terminalRef,
      containerRef,
      isPointerResizingRef,
    })
    scheduleWebglCanvasTransformCleanup()
    return
  }

  const committedSessionId = sessionId
  if (terminal && isTerminalGeometryAttachPending(terminal, committedSessionId)) {
    // Before any revision is taken (I3), and with no failure record when it ends (I2).
    const attach = await waitForTerminalGeometryAttach(terminal, committedSessionId)
    onAttachSettled?.()
    if (
      attach === 'dropped' ||
      latestSessionIdRef.current !== committedSessionId ||
      terminalRef.current !== terminal ||
      suppressPtyResizeRef.current
    ) {
      return
    }
    // Safe to take the revision just after the post-attach initial commit's baseline: this send
    // comes at least 4 stable-measurement frames later, and a superseded revision returns quietly.
  }
  const geometryRevision = terminal ? beginTerminalGeometryCommit(terminal) : null
  const pendingCommittedPtySizeRef: MutableRefObject<PtySize | null> = {
    current: lastCommittedPtySizeRef.current,
  }

  try {
    await commitSettledTerminalNodeGeometry({
      terminalRef,
      fitAddonRef,
      containerRef,
      isPointerResizingRef,
      lastCommittedPtySizeRef: pendingCommittedPtySizeRef,
      sessionId,
      reason,
      geometryRevision,
      shouldCommit: () =>
        latestSessionIdRef.current === committedSessionId && terminalRef.current === terminal,
    })
  } catch (error) {
    if (
      latestSessionIdRef.current !== committedSessionId ||
      terminalRef.current !== terminal ||
      (terminal &&
        geometryRevision !== null &&
        !isTerminalGeometryCommitCurrent(terminal, geometryRevision))
    ) {
      if (terminal && geometryRevision !== null) {
        markTerminalGeometryCommitSettled(terminal, geometryRevision)
      }
      return
    }
    lastCommittedPtySizeRef.current = null
    logTerminalGeometryDiagnostics({
      event: 'geometry-commit-failed',
      terminal,
      fitAddon: fitAddonRef.current,
      container: containerRef.current,
      sessionId,
      reason,
      extraDetails: { error: error instanceof Error ? error.message : String(error) },
    })
    if (terminal && geometryRevision !== null) {
      markTerminalGeometryCommitFailed(terminal, geometryRevision, { reason, error })
    }
    return
  }

  if (latestSessionIdRef.current !== committedSessionId || terminalRef.current !== terminal) {
    if (terminal && geometryRevision !== null) {
      markTerminalGeometryCommitSettled(terminal, geometryRevision)
    }
    return
  }

  if (
    terminal &&
    geometryRevision !== null &&
    !isTerminalGeometryCommitCurrent(terminal, geometryRevision)
  ) {
    return
  }

  lastCommittedPtySizeRef.current = pendingCommittedPtySizeRef.current
  if (terminal && geometryRevision !== null) {
    markTerminalGeometryCommitSettled(terminal, geometryRevision)
  }
  scheduleWebglCanvasTransformCleanup()
}

export function useCommittedTerminalGeometry(
  params: CommittedTerminalGeometryParams,
): (reason: CommitTerminalGeometryReason) => void {
  const {
    terminalRef,
    fitAddonRef,
    containerRef,
    isPointerResizingRef,
    lastCommittedPtySizeRef,
    suppressPtyResizeRef,
    latestSessionIdRef,
    sessionId,
    scheduleWebglCanvasTransformCleanup,
  } = params
  const commitQueueRef = useRef<{
    sessionId: string
    terminal: Terminal | null
    chain: Promise<void>
    /** A commit is waiting for the attach: later requests join it (it measures when it sends). */
    waitingForAttach: boolean
  } | null>(null)

  return useCallback(
    (reason: CommitTerminalGeometryReason) => {
      const currentTerminal = terminalRef.current
      if (
        commitQueueRef.current?.sessionId !== sessionId ||
        commitQueueRef.current.terminal !== currentTerminal
      ) {
        commitQueueRef.current = {
          sessionId,
          terminal: currentTerminal,
          chain: Promise.resolve(),
          waitingForAttach: false,
        }
      }
      const queue = commitQueueRef.current
      if (queue.waitingForAttach) {
        return
      }
      if (currentTerminal && isTerminalGeometryAttachPending(currentTerminal, sessionId)) {
        queue.waitingForAttach = true
      }
      const settleWaiting = (): void => {
        queue.waitingForAttach = false
      }
      const commit = () => {
        if (
          terminalRef.current !== queue.terminal ||
          latestSessionIdRef.current !== queue.sessionId
        ) {
          return Promise.resolve()
        }
        return commitTerminalGeometryForCurrentSession(
          {
            terminalRef,
            fitAddonRef,
            containerRef,
            isPointerResizingRef,
            lastCommittedPtySizeRef,
            suppressPtyResizeRef,
            latestSessionIdRef,
            sessionId,
            scheduleWebglCanvasTransformCleanup,
          },
          reason,
          settleWaiting,
        )
      }
      queue.chain = queue.chain.then(commit, commit).finally(settleWaiting)
    },
    [
      containerRef,
      fitAddonRef,
      isPointerResizingRef,
      lastCommittedPtySizeRef,
      latestSessionIdRef,
      scheduleWebglCanvasTransformCleanup,
      sessionId,
      suppressPtyResizeRef,
      terminalRef,
    ],
  )
}
