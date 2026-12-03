import type { MutableRefObject } from 'react'
import type { Terminal } from '@xterm/xterm'
import { syncTerminalWindowsPty } from '@shared/terminal/xtermParser'
import type {
  AttachTerminalResult,
  PresentationSnapshotTerminalResult,
  TerminalDiagnosticsLogInput,
} from '@shared/contracts/dto'
import type { AgentLaunchMode, WorkspaceNodeKind } from '../../types'
import type { AttachablePtyApi } from './attachablePty'
import { containsMeaningfulTerminalDisplayContent } from './hydrationReplacement'
import { attachAfterPresentationSnapshot } from './presentationSnapshotReplayCursor'
import type { TerminalThemeMode } from './theme'
import { registerRuntimeTerminalRendererHealth } from './runtimeRendererHealth'
import type { TerminalRendererRecoveryRequest } from './runtimeRendererHealth'
import type { TerminalRendererKind } from './useWebglCanvasTransformCleanupScheduler'
import type { XtermSession } from './xtermSession'
import type { InitialTerminalNodeGeometryCommitResult } from './terminalGeometryTypes'
import {
  requestPresentationSnapshot,
  requestPresentationSnapshotAfterGeometry,
} from './presentationSnapshotGeometry'

export { attachAfterPresentationSnapshot } from './presentationSnapshotReplayCursor'

export type TerminalHydrationBaselineSource =
  | 'empty'
  | 'placeholder_snapshot'
  | 'presentation_snapshot'
  | 'live_pty_snapshot'

export function shouldGateRestoredAgentInput(options: {
  kind: WorkspaceNodeKind
  persistedSnapshot: string
  agentResumeSessionIdVerified: boolean
  agentLaunchMode: AgentLaunchMode | null
}): boolean {
  void options.persistedSnapshot
  void options.agentResumeSessionIdVerified
  void options.agentLaunchMode

  return options.kind === 'agent'
}

export function isRestoredAgentRuntime(options: {
  kind: WorkspaceNodeKind
  agentResumeSessionIdVerified: boolean
  agentLaunchMode: AgentLaunchMode | null
  isLiveSessionReattach?: boolean
}): boolean {
  // A new Claude launch already owns its --session-id; verified identity is not a resume.
  if (options.agentLaunchMode === 'new' && !options.isLiveSessionReattach) {
    return false
  }
  return (
    options.kind === 'agent' &&
    (options.agentResumeSessionIdVerified || options.agentLaunchMode === 'resume')
  )
}

export function shouldAwaitRestoredAgentVisibleOutput(options: {
  kind: WorkspaceNodeKind
  agentResumeSessionIdVerified: boolean
  agentLaunchMode: AgentLaunchMode | null
  isLiveSessionReattach?: boolean
}): boolean {
  return isRestoredAgentRuntime(options)
}

export function shouldRequirePostGeometrySnapshotOutput(options: {
  kind: WorkspaceNodeKind
  isLiveSessionReattach: boolean
  agentResumeSessionIdVerified: boolean
  agentLaunchMode: AgentLaunchMode | null
}): boolean {
  return isRestoredAgentRuntime(options) && !options.isLiveSessionReattach
}

export function shouldProtectRestoredAgentHistory(options: {
  kind: WorkspaceNodeKind
  agentResumeSessionIdVerified: boolean
  agentLaunchMode: AgentLaunchMode | null
  persistedSnapshot: string
}): boolean {
  return (
    options.kind === 'agent' &&
    (options.agentResumeSessionIdVerified ||
      options.agentLaunchMode === 'resume' ||
      options.persistedSnapshot.trim().length > 0)
  )
}

export function isAuthoritativeHydrationBaselineSource(
  source: TerminalHydrationBaselineSource,
): boolean {
  return source === 'presentation_snapshot' || source === 'live_pty_snapshot'
}

export function shouldTreatHydratedAgentBaselineAsPlaceholder(options: {
  kind: WorkspaceNodeKind
  agentResumeSessionIdVerified: boolean
  agentLaunchMode: AgentLaunchMode | null
  persistedSnapshot: string
  baselineSource: TerminalHydrationBaselineSource
}): boolean {
  return (
    shouldProtectRestoredAgentHistory({
      kind: options.kind,
      agentResumeSessionIdVerified: options.agentResumeSessionIdVerified,
      agentLaunchMode: options.agentLaunchMode,
      persistedSnapshot: options.persistedSnapshot,
    }) && options.baselineSource === 'placeholder_snapshot'
  )
}

export function shouldProtectHydratedAgentHistory(options: {
  kind: WorkspaceNodeKind
  agentResumeSessionIdVerified: boolean
  agentLaunchMode: AgentLaunchMode | null
  persistedSnapshot: string
}): boolean {
  return shouldProtectRestoredAgentHistory({
    kind: options.kind,
    agentResumeSessionIdVerified: options.agentResumeSessionIdVerified,
    agentLaunchMode: options.agentLaunchMode,
    persistedSnapshot: options.persistedSnapshot,
  })
}

export function shouldReusePreservedXtermSession(options: {
  preservedSession: XtermSession | null
  terminalClientResetVersion: number
}): options is {
  preservedSession: XtermSession
  terminalClientResetVersion: number
} {
  return (
    options.preservedSession !== null &&
    options.terminalClientResetVersion === 0 &&
    options.preservedSession.renderer.kind === 'dom'
  )
}

type VisibleOutputCheckHandle = number

export function createRestoredAgentVisibleOutputObserver({
  hasVisibleOutput,
  onReady,
  scheduleCheck = callback => window.setTimeout(callback, 50),
  cancelCheck = handle => {
    window.clearTimeout(handle)
  },
  maxChecks = 200,
  meaningfulOutputGraceChecks = 20,
}: {
  hasVisibleOutput: () => boolean
  onReady: () => void
  scheduleCheck?: (callback: () => void) => VisibleOutputCheckHandle
  cancelCheck?: (handle: VisibleOutputCheckHandle) => void
  maxChecks?: number
  meaningfulOutputGraceChecks?: number
}) {
  let isWaiting = false
  let checkHandle: VisibleOutputCheckHandle | null = null
  let checkCount = 0
  let meaningfulOutputObservedAtCheck: number | null = null

  const cancelScheduledCheck = (): void => {
    if (checkHandle === null) {
      return
    }

    cancelCheck(checkHandle)
    checkHandle = null
  }

  const markReady = (): void => {
    if (!isWaiting) {
      return
    }

    isWaiting = false
    cancelScheduledCheck()
    onReady()
  }

  const scheduleVisibleOutputCheck = (): void => {
    if (!isWaiting || checkHandle !== null) {
      return
    }

    if (checkCount >= maxChecks) {
      markReady()
      return
    }

    checkCount += 1
    checkHandle = scheduleCheck(() => {
      checkHandle = null
      if (!isWaiting) {
        return
      }

      if (hasVisibleOutput()) {
        markReady()
        return
      }

      if (
        meaningfulOutputObservedAtCheck !== null &&
        checkCount - meaningfulOutputObservedAtCheck >= meaningfulOutputGraceChecks
      ) {
        markReady()
        return
      }

      scheduleVisibleOutputCheck()
    })
  }

  return {
    beginWaiting: () => {
      isWaiting = true
      checkCount = 0
      meaningfulOutputObservedAtCheck = null
      if (hasVisibleOutput()) {
        markReady()
        return
      }

      scheduleVisibleOutputCheck()
    },
    notifyOutputObserved: (data: string) => {
      if (!isWaiting) {
        return
      }

      if (hasVisibleOutput()) {
        markReady()
        return
      }

      if (containsMeaningfulTerminalDisplayContent(data)) {
        meaningfulOutputObservedAtCheck ??= checkCount
        scheduleVisibleOutputCheck()
      }
    },
    notifyWriteCommitted: (data?: string) => {
      if (!isWaiting) {
        return
      }

      if (
        hasVisibleOutput() ||
        (typeof data === 'string' && containsMeaningfulTerminalDisplayContent(data))
      ) {
        markReady()
        return
      }

      scheduleVisibleOutputCheck()
    },
    stopWaiting: () => {
      isWaiting = false
      cancelScheduledCheck()
    },
    dispose: () => {
      isWaiting = false
      cancelScheduledCheck()
    },
  }
}

export function scheduleTestEnvironmentTerminalAutoFocus(options: {
  enabled: boolean
  container: HTMLDivElement | null
  terminal: Terminal
  scheduleTranscriptSync: () => void
}): number | null {
  if (!options.enabled || !options.container) {
    return null
  }

  return window.requestAnimationFrame(() => {
    const activeElement = document.activeElement instanceof Element ? document.activeElement : null
    const activeTerminalScope = activeElement?.closest('[data-cove-focus-scope="terminal"]') ?? null
    const shouldAutoFocusTerminal =
      !activeElement ||
      activeElement === document.body ||
      activeElement === document.documentElement ||
      activeTerminalScope === options.container

    if (shouldAutoFocusTerminal) {
      options.terminal.focus()
    }

    options.scheduleTranscriptSync()
  })
}

export {
  requestPresentationSnapshot,
  requestPresentationSnapshotAfterGeometry,
} from './presentationSnapshotGeometry'

/** Applies the PTY host's ConPTY answer to the runtime terminal as presentation snapshots arrive. */
export function createHostWindowsPtySync(
  terminal: Pick<Terminal, 'options'>,
): (windowsPty: PresentationSnapshotTerminalResult['windowsPty']) => void {
  return windowsPty => syncTerminalWindowsPty(terminal, windowsPty)
}

export function prepareRuntimePresentationAttach(options: {
  ptyApi: AttachablePtyApi
  sessionId: string
  isLiveSessionReattach: boolean
  commitInitialGeometry: (
    baselineSnapshot: PresentationSnapshotTerminalResult | null,
    attached: AttachTerminalResult | undefined,
  ) => Promise<InitialTerminalNodeGeometryCommitResult | null>
  requirePostGeometrySnapshotOutput?: boolean
  /** Receives the PTY host's ConPTY answer from every presentation snapshot, before attach. */
  onHostWindowsPty?: (windowsPty: PresentationSnapshotTerminalResult['windowsPty']) => void
}): {
  attachPromise: Promise<AttachTerminalResult | undefined>
  presentationSnapshotPromise: Promise<PresentationSnapshotTerminalResult | null>
} {
  const tapHostWindowsPty = (
    snapshot: PresentationSnapshotTerminalResult | null,
  ): PresentationSnapshotTerminalResult | null => {
    if (snapshot) {
      options.onHostWindowsPty?.(snapshot.windowsPty)
    }
    return snapshot
  }
  // Applied inside the promise attach waits on, so the host answer precedes any live byte.
  const preAttachPresentationSnapshotPromise = requestPresentationSnapshot(options.sessionId).then(
    tapHostWindowsPty,
  )
  const attachPromise = attachAfterPresentationSnapshot({
    ptyApi: options.ptyApi,
    sessionId: options.sessionId,
    presentationSnapshotPromise: preAttachPresentationSnapshotPromise,
  })
  const initialGeometryCommitPromise = Promise.all([
    attachPromise,
    preAttachPresentationSnapshotPromise,
  ])
    .then(async ([attached, baselineSnapshot]) => {
      return await options.commitInitialGeometry(baselineSnapshot, attached)
    })
    .catch(() => null)
  const presentationSnapshotPromise = Promise.all([
    preAttachPresentationSnapshotPromise,
    initialGeometryCommitPromise,
  ]).then(([baselineSnapshot, initialGeometry]) => {
    const expectedGeometry = initialGeometry
      ? {
          cols: initialGeometry.cols,
          rows: initialGeometry.rows,
          geometryRevision: initialGeometry.geometryRevision,
        }
      : null
    if (options.isLiveSessionReattach) {
      if (!initialGeometry) {
        return baselineSnapshot
      }

      return requestPresentationSnapshotAfterGeometry({
        sessionId: options.sessionId,
        expectedGeometry,
        maxAttempts: initialGeometry.changed === true ? 8 : 1,
      })
        .then(tapHostWindowsPty)
        .then(snapshot => snapshot ?? (initialGeometry.changed === true ? null : baselineSnapshot))
    }

    const baselineHasMeaningfulScreen =
      baselineSnapshot !== null &&
      containsMeaningfulTerminalDisplayContent(baselineSnapshot.serializedScreen)
    const shouldRequireFreshMeaningfulScreen =
      options.requirePostGeometrySnapshotOutput === true &&
      (initialGeometry?.changed === true || !baselineHasMeaningfulScreen)

    return requestPresentationSnapshotAfterGeometry({
      sessionId: options.sessionId,
      expectedGeometry,
      minAppliedSeqExclusive: shouldRequireFreshMeaningfulScreen
        ? (baselineSnapshot?.appliedSeq ?? 0)
        : null,
      requireMeaningfulSerializedScreen: shouldRequireFreshMeaningfulScreen,
      maxAttempts: shouldRequireFreshMeaningfulScreen ? 80 : 8,
    }).then(tapHostWindowsPty)
  })

  return { attachPromise, presentationSnapshotPromise }
}

export function registerRuntimeRendererAndThemeSync(options: {
  terminal: Terminal
  renderer: XtermSession['renderer']
  containerRef: MutableRefObject<HTMLDivElement | null>
  activeRendererKindRef: MutableRefObject<TerminalRendererKind>
  isTerminalHydratedRef: MutableRefObject<boolean>
  syncTerminalSize: () => void
  scheduleWebglCanvasTransformCleanup: () => void
  log: (event: string, details?: TerminalDiagnosticsLogInput['details']) => void
  requestRecovery: (request: TerminalRendererRecoveryRequest) => void
  terminalThemeMode: TerminalThemeMode
  applyTerminalTheme: () => void
  reportOpenCodeThemeMode: () => void
}) {
  const runtimeRendererHealth = registerRuntimeTerminalRendererHealth({
    terminal: options.terminal,
    renderer: options.renderer,
    containerRef: options.containerRef,
    activeRendererKindRef: options.activeRendererKindRef,
    isTerminalHydratedRef: options.isTerminalHydratedRef,
    syncTerminalSize: options.syncTerminalSize,
    scheduleWebglCanvasTransformCleanup: options.scheduleWebglCanvasTransformCleanup,
    log: options.log,
    requestRecovery: options.requestRecovery,
  })

  const handleThemeChange = () => {
    if (options.terminalThemeMode !== 'sync-with-ui') {
      return
    }
    options.applyTerminalTheme()
    options.reportOpenCodeThemeMode()
  }

  window.addEventListener('opencove-theme-changed', handleThemeChange)
  return () => {
    window.removeEventListener('opencove-theme-changed', handleThemeChange)
    runtimeRendererHealth.dispose()
  }
}
