import { captureInputProvenance } from './sessionStateWatcherEvidence'
import type { SessionInteraction } from '../../../../shared/runtime/sessionInputProvenance'
import type { ClaudeTranscriptObservation } from '../../../../shared/runtime/agentHook/claudeTranscript'
import {
  createSessionStatePublisher,
  createSessionMetadataPublisher,
  captureSessionStateObservation,
  reportSessionStateWatcherFailure,
} from './sessionStateWatcherPublisher'
import type { AgentSessionDiscovery } from '../../../agent/application/ports/AgentSessionDiscovery'
import type {
  SessionStateWatcherStartInput,
  OwnedSessionStateWatcherInput,
} from './sessionStateWatcherInput'
export type { SessionStateWatcherStartInput } from './sessionStateWatcherInput'
import type {
  TerminalSessionMetadataEvent,
  TerminalSessionStateEvent,
} from '../../../../shared/contracts/dto'
import {
  captureGeminiSessionDiscoveryCursor,
  type GeminiSessionDiscoveryCursor,
} from '../../../agent/infrastructure/cli/AgentSessionLocatorProviders'
import { OpenCodeSessionStateWatcher } from '../../../agent/infrastructure/watchers/OpenCodeSessionStateWatcher'
import { resolveSessionFilePath } from '../../../agent/infrastructure/watchers/SessionFileResolver'
import { resolveDiscoveredSessionId } from './sessionStateWatcherDiscovery'
import { shouldBroadcastOptimisticWorkingFromInteraction } from './sessionStateWatcherInteraction'
import { resolveSessionStateWatcherRetryDelay } from './sessionStateWatcherShared'
import {
  createSessionFileStateWatcher,
  resolveProgramStatusApp,
  resolveSessionStateObservationKind,
} from './sessionStateWatcherProvider'
import { ProgramStatusStateWatcher } from '../../domain/programStatusStateWatcher'
import { SessionFileReadHistory } from './sessionFileReadHistory'

const SESSION_STATE_WATCHER_LOCATE_TIMEOUT_MS = 1_500
const SESSION_STATE_WATCHER_FILE_TIMEOUT_MS = 1_500
const SESSION_STATE_WATCHER_RETRY_MAX_IDLE_MS = 30 * 60_000

type SendToAllWindows = <Payload>(channel: string, payload: Payload) => void
type DisposableSessionWatcher = {
  dispose: () => void
  noteInteraction?: (data?: string) => void
  /** Terminal output of the observed session, for watchers that read the PTY stream. */
  noteOutput?: (data: string) => void
}

export function createSessionStateWatcherController({
  sendToAllWindows,
  reportIssue,
  onState,
  onClaudeTranscript,
  onMetadata,
  sessionDiscovery,
}: {
  sendToAllWindows: SendToAllWindows
  reportIssue: (message: string) => void
  onState?: (event: TerminalSessionStateEvent) => void
  onClaudeTranscript?: (record: ClaudeTranscriptObservation) => void
  onMetadata?: (event: TerminalSessionMetadataEvent) => void
  sessionDiscovery?: AgentSessionDiscovery
}): {
  start: (input: SessionStateWatcherStartInput) => void
  noteInteraction: SessionInteraction
  noteOutput: (sessionId: string, data: string) => void
  disposeSession: (sessionId: string, forgetHistory?: boolean) => void
  dispose: () => void
} {
  const readHistory = new SessionFileReadHistory()
  const stateWatcherBySession = new Map<string, DisposableSessionWatcher>()
  const stateWatcherVersionBySession = new Map<string, number>()
  const stateWatcherStartInputBySession = new Map<string, OwnedSessionStateWatcherInput>()
  const stateWatcherLastInteractionAtMsBySession = new Map<string, number>()
  const stateWatcherResolvedResumeSessionIdBySession = new Map<string, string>()
  const stateWatcherRetryCountBySession = new Map<string, number>()
  const stateWatcherRetryTimerBySession = new Map<string, NodeJS.Timeout>()
  const stateWatcherStartingSessionIds = new Set<string>()
  const stateWatcherLastBroadcastResumeSessionIdBySession = new Map<string, string>()
  const geminiDiscoveryCursorBySession = new Map<string, GeminiSessionDiscoveryCursor>()
  const geminiDiscoveryCursorPendingSessionIds = new Set<string>()
  const stateWatcherPendingImmediateRetryBySession = new Set<string>()

  const bumpStateWatcherVersion = (sessionId: string): number => {
    const next = (stateWatcherVersionBySession.get(sessionId) ?? 0) + 1
    stateWatcherVersionBySession.set(sessionId, next)
    return next
  }

  const cancelSessionStateWatcherRetry = (sessionId: string): void => {
    const timer = stateWatcherRetryTimerBySession.get(sessionId)
    if (!timer) {
      return
    }

    clearTimeout(timer)
    stateWatcherRetryTimerBySession.delete(sessionId)
  }

  const broadcastSessionMetadata = createSessionMetadataPublisher({ sendToAllWindows, onMetadata })

  const clearSessionStateWatcher = (
    sessionId: string,
    options: { disposeStartInput?: boolean } = {},
  ): void => {
    bumpStateWatcherVersion(sessionId)
    cancelSessionStateWatcherRetry(sessionId)
    stateWatcherStartingSessionIds.delete(sessionId)

    const watcher = stateWatcherBySession.get(sessionId)
    if (watcher) {
      watcher.dispose()
      stateWatcherBySession.delete(sessionId)
    }

    if (options.disposeStartInput === true) {
      stateWatcherStartInputBySession.delete(sessionId)
      stateWatcherLastInteractionAtMsBySession.delete(sessionId)
      stateWatcherResolvedResumeSessionIdBySession.delete(sessionId)
      stateWatcherRetryCountBySession.delete(sessionId)
      stateWatcherLastBroadcastResumeSessionIdBySession.delete(sessionId)
      geminiDiscoveryCursorBySession.delete(sessionId)
      geminiDiscoveryCursorPendingSessionIds.delete(sessionId)
      stateWatcherPendingImmediateRetryBySession.delete(sessionId)
    }
  }

  const scheduleSessionStateWatcherAttempt = (
    sessionId: string,
    watcherVersion: number,
    delayMs: number,
  ): void => {
    cancelSessionStateWatcherRetry(sessionId)

    const input = stateWatcherStartInputBySession.get(sessionId)
    if (!input) {
      return
    }

    const lastInteractionAtMs = stateWatcherLastInteractionAtMsBySession.get(sessionId) ?? null
    const retryAnchorMs =
      typeof lastInteractionAtMs === 'number' ? lastInteractionAtMs : input.startedAtMs
    if (Date.now() - retryAnchorMs > SESSION_STATE_WATCHER_RETRY_MAX_IDLE_MS) {
      return
    }

    stateWatcherRetryTimerBySession.set(
      sessionId,
      setTimeout(() => {
        void attemptStartSessionStateWatcher(sessionId, watcherVersion)
      }, delayMs),
    )
  }

  const broadcastSessionMetadataOnce = (sessionId: string, resumeSessionId: string): void => {
    const previous = stateWatcherLastBroadcastResumeSessionIdBySession.get(sessionId) ?? null
    if (previous === resumeSessionId) {
      return
    }

    stateWatcherLastBroadcastResumeSessionIdBySession.set(sessionId, resumeSessionId)
    broadcastSessionMetadata(sessionId, resumeSessionId)
  }

  const broadcastSessionState = createSessionStatePublisher({
    getInput: sessionId => stateWatcherStartInputBySession.get(sessionId),
    onState,
    onClaudeTranscript,
  })

  const scheduleRetry = (sessionId: string, watcherVersion: number): void => {
    const attempt = stateWatcherRetryCountBySession.get(sessionId) ?? 0
    stateWatcherRetryCountBySession.set(sessionId, attempt + 1)
    scheduleSessionStateWatcherAttempt(
      sessionId,
      watcherVersion,
      resolveSessionStateWatcherRetryDelay(attempt),
    )
  }

  async function attemptStartSessionStateWatcher(
    sessionId: string,
    watcherVersion: number,
  ): Promise<void> {
    if (stateWatcherStartingSessionIds.has(sessionId) || stateWatcherBySession.has(sessionId)) {
      return
    }

    const input = stateWatcherStartInputBySession.get(sessionId)
    if (!input) {
      return
    }

    if ((stateWatcherVersionBySession.get(sessionId) ?? 0) !== watcherVersion) {
      return
    }

    stateWatcherStartingSessionIds.add(sessionId)

    const isCurrent = (): boolean =>
      stateWatcherVersionBySession.get(sessionId) === watcherVersion &&
      input.discovery?.isCurrent() !== false
    const observation = captureSessionStateObservation(
      input,
      watcherVersion,
      onClaudeTranscript,
      broadcastSessionState,
    )
    const handleWatcherError = (error: unknown): void => {
      if (!isCurrent()) {
        return
      }
      reportSessionStateWatcherFailure(input.provider, sessionId, error, reportIssue)
      observation.unavailable(sessionId)
      clearSessionStateWatcher(sessionId)
      scheduleSessionStateWatcherAttempt(
        sessionId,
        stateWatcherVersionBySession.get(sessionId) ?? 0,
        resolveSessionStateWatcherRetryDelay(0),
      )
    }
    const onWatcherState: typeof broadcastSessionState = (...args) => {
      if (isCurrent()) {
        observation.state(...args)
      }
    }

    try {
      const lastInteractionAtMs = stateWatcherLastInteractionAtMsBySession.get(sessionId) ?? null
      const startedAtHints = [
        ...(typeof lastInteractionAtMs === 'number' && lastInteractionAtMs !== input.startedAtMs
          ? [lastInteractionAtMs]
          : []),
        input.startedAtMs,
      ]

      const discovered = input.discovery ? await input.discovery.resolve() : null
      const resolvedSessionId = input.discovery
        ? (discovered?.resumeSessionId ?? null)
        : (input.resumeSessionId ??
          stateWatcherResolvedResumeSessionIdBySession.get(sessionId) ??
          (await resolveDiscoveredSessionId({
            sessionId,
            input,
            startedAtHints,
            geminiDiscoveryCursorBySession,
            locateTimeoutMs: SESSION_STATE_WATCHER_LOCATE_TIMEOUT_MS,
          })))

      if (!isCurrent()) {
        return
      }

      if (resolvedSessionId) {
        observation.bind(resolvedSessionId)
      }
      if (!resolvedSessionId) {
        if (stateWatcherPendingImmediateRetryBySession.delete(sessionId)) {
          stateWatcherRetryCountBySession.set(sessionId, 0)
          scheduleSessionStateWatcherAttempt(sessionId, watcherVersion, 0)
          return
        }

        scheduleRetry(sessionId, watcherVersion)
        return
      }

      stateWatcherResolvedResumeSessionIdBySession.set(sessionId, resolvedSessionId)
      broadcastSessionMetadataOnce(sessionId, resolvedSessionId)

      if (resolveSessionStateObservationKind(input.provider) === 'provider-api') {
        if (!input.opencodeBaseUrl) {
          reportIssue(`[opencove] state watcher missing opencode baseUrl for session ${sessionId}`)
          return
        }

        const watcher = new OpenCodeSessionStateWatcher({
          sessionId,
          opencodeSessionId: resolvedSessionId,
          baseUrl: input.opencodeBaseUrl,
          cwd: input.cwd,
          launchMode: input.launchMode,
          onState: onWatcherState,
          onError: handleWatcherError,
        })

        if (!isCurrent()) {
          watcher.dispose()
          return
        }

        stateWatcherBySession.set(sessionId, watcher)
        watcher.start()
        cancelSessionStateWatcherRetry(sessionId)
        stateWatcherRetryCountBySession.delete(sessionId)
        return
      }

      const sessionFilePath =
        discovered?.filePath ??
        (await resolveSessionFilePath({
          provider: input.provider,
          cwd: input.cwd,
          sessionId: resolvedSessionId,
          startedAtMs: input.startedAtMs,
          timeoutMs: SESSION_STATE_WATCHER_FILE_TIMEOUT_MS,
        }))

      if (!isCurrent()) {
        return
      }

      if (!sessionFilePath) {
        if (stateWatcherPendingImmediateRetryBySession.delete(sessionId)) {
          stateWatcherRetryCountBySession.set(sessionId, 0)
          scheduleSessionStateWatcherAttempt(sessionId, watcherVersion, 0)
          return
        }

        scheduleRetry(sessionId, watcherVersion)
        return
      }

      const watcher = createSessionFileStateWatcher({
        provider: input.provider,
        sessionId,
        filePath: sessionFilePath,
        launchMode: input.launchMode,
        initialRead: readHistory.take(input),
        onState: onWatcherState,
        onClaudeTranscript: record => {
          if (!isCurrent()) {
            return
          }
          onClaudeTranscript?.({
            ...record,
            sessionId,
            providerSessionId: resolvedSessionId,
            incarnation: observation.incarnation ?? sessionId,
            generation: watcherVersion,
            conversationGeneration: observation.generation,
            conversationCapture: observation.capture,
          })
        },
        onUnavailable: unavailableSessionId => {
          if (isCurrent()) {
            observation.unavailable(unavailableSessionId)
          }
        },
        onError: handleWatcherError,
      })

      if (!watcher) {
        reportIssue(
          `[opencove] state watcher has no session-file observer for ${input.provider} session ${sessionId}`,
        )
        return
      }

      if (!isCurrent()) {
        watcher.dispose()
        return
      }

      stateWatcherBySession.set(sessionId, watcher)
      watcher.start()
      cancelSessionStateWatcherRetry(sessionId)
      stateWatcherRetryCountBySession.delete(sessionId)
    } finally {
      if (stateWatcherVersionBySession.get(sessionId) === watcherVersion) {
        stateWatcherStartingSessionIds.delete(sessionId)
      }
    }
  }

  const start = (input: SessionStateWatcherStartInput): void => {
    clearSessionStateWatcher(input.sessionId, { disposeStartInput: true })
    if (resolveSessionStateObservationKind(input.provider) === 'none') {
      // Nothing to discover or watch; never poll for a file that cannot exist.
      return
    }
    const ownedInput = { ...input, discovery: sessionDiscovery?.capture(input.sessionId) ?? null }
    stateWatcherStartInputBySession.set(input.sessionId, ownedInput)
    stateWatcherLastInteractionAtMsBySession.set(input.sessionId, input.startedAtMs)

    const watcherVersion = stateWatcherVersionBySession.get(input.sessionId) ?? 0
    const programStatusApp = resolveProgramStatusApp(input.provider)
    if (programStatusApp) {
      // The provider pushes every transition into its own output: nothing to discover or poll.
      const observation = captureSessionStateObservation(
        ownedInput,
        watcherVersion,
        onClaudeTranscript,
        broadcastSessionState,
      )
      const watcher = new ProgramStatusStateWatcher({
        sessionId: input.sessionId,
        app: programStatusApp,
        onState: (sessionId, state) => {
          if ((stateWatcherVersionBySession.get(sessionId) ?? 0) === watcherVersion) {
            observation.state(sessionId, state)
          }
        },
      })
      stateWatcherBySession.set(input.sessionId, watcher)
      watcher.start()
      return
    }

    if (input.provider === 'gemini' && input.launchMode === 'new' && !input.resumeSessionId) {
      // Recapturing after launch can miss Gemini's new file; explicit null also skips capture.
      if (input.geminiDiscoveryCursor !== undefined) {
        if (input.geminiDiscoveryCursor) {
          geminiDiscoveryCursorBySession.set(input.sessionId, input.geminiDiscoveryCursor)
        }

        scheduleSessionStateWatcherAttempt(input.sessionId, watcherVersion, 0)
        return
      }

      geminiDiscoveryCursorPendingSessionIds.add(input.sessionId)
      void captureGeminiSessionDiscoveryCursor(input.cwd)
        .then(cursor => {
          if ((stateWatcherVersionBySession.get(input.sessionId) ?? 0) !== watcherVersion) {
            return
          }

          if (stateWatcherStartInputBySession.get(input.sessionId) !== ownedInput) {
            return
          }

          geminiDiscoveryCursorPendingSessionIds.delete(input.sessionId)
          geminiDiscoveryCursorBySession.set(input.sessionId, cursor)
          scheduleSessionStateWatcherAttempt(input.sessionId, watcherVersion, 0)
        })
        .catch(() => {
          if ((stateWatcherVersionBySession.get(input.sessionId) ?? 0) !== watcherVersion) {
            return
          }

          if (stateWatcherStartInputBySession.get(input.sessionId) !== ownedInput) {
            return
          }

          geminiDiscoveryCursorPendingSessionIds.delete(input.sessionId)
          scheduleSessionStateWatcherAttempt(input.sessionId, watcherVersion, 0)
        })
      return
    }

    scheduleSessionStateWatcherAttempt(input.sessionId, watcherVersion, 0)
  }

  const noteInteraction: SessionInteraction = (sessionId, data, provenance) => {
    const input = stateWatcherStartInputBySession.get(sessionId)
    if (!input) {
      return
    }

    const interactionAtMs = Date.now()
    stateWatcherLastInteractionAtMsBySession.set(sessionId, interactionAtMs)

    if (shouldBroadcastOptimisticWorkingFromInteraction({ provider: input.provider, data })) {
      const evidence = captureInputProvenance(sessionId, provenance, onClaudeTranscript)
      broadcastSessionState(sessionId, 'working', { evidence })
    }

    const shouldForceImmediateRetry =
      input.provider === 'gemini' &&
      input.launchMode === 'new' &&
      !stateWatcherResolvedResumeSessionIdBySession.has(sessionId) &&
      typeof data === 'string' &&
      /[\r\n]/.test(data)

    const watcher = stateWatcherBySession.get(sessionId)
    if (watcher?.noteInteraction) {
      watcher.noteInteraction(data)
      return
    }

    if (watcher) {
      return
    }

    if (geminiDiscoveryCursorPendingSessionIds.has(sessionId)) {
      if (shouldForceImmediateRetry) {
        stateWatcherPendingImmediateRetryBySession.add(sessionId)
      }

      return
    }

    if (stateWatcherStartingSessionIds.has(sessionId)) {
      if (shouldForceImmediateRetry) {
        stateWatcherPendingImmediateRetryBySession.add(sessionId)
      }

      return
    }

    stateWatcherRetryCountBySession.set(sessionId, 0)
    scheduleSessionStateWatcherAttempt(
      sessionId,
      stateWatcherVersionBySession.get(sessionId) ?? 0,
      0,
    )
  }

  const noteOutput = (sessionId: string, data: string): void => {
    stateWatcherBySession.get(sessionId)?.noteOutput?.(data)
  }

  const disposeSession = (sessionId: string, forgetHistory = false): void => {
    clearSessionStateWatcher(sessionId, { disposeStartInput: true })
    readHistory.release(sessionId, forgetHistory)
  }

  const dispose = (): void => {
    readHistory.clear()
    stateWatcherBySession.forEach(watcher => {
      watcher.dispose()
    })
    stateWatcherBySession.clear()
    stateWatcherVersionBySession.clear()
    stateWatcherStartInputBySession.clear()
    stateWatcherLastInteractionAtMsBySession.clear()
    stateWatcherResolvedResumeSessionIdBySession.clear()
    stateWatcherRetryCountBySession.clear()
    stateWatcherStartingSessionIds.clear()
    stateWatcherLastBroadcastResumeSessionIdBySession.clear()
    geminiDiscoveryCursorBySession.clear()
    geminiDiscoveryCursorPendingSessionIds.clear()
    stateWatcherPendingImmediateRetryBySession.clear()

    stateWatcherRetryTimerBySession.forEach(timer => {
      clearTimeout(timer)
    })
    stateWatcherRetryTimerBySession.clear()
  }

  return {
    start,
    noteInteraction,
    noteOutput,
    disposeSession,
    dispose,
  }
}
