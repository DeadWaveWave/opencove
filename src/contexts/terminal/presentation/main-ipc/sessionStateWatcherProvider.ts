import type { ClaudeTranscriptObservation } from '../../../../shared/runtime/agentHook/claudeTranscript'
import type {
  AgentLaunchMode,
  AgentProviderId,
  TerminalSessionState,
} from '../../../../shared/contracts/dto'
import { GeminiSessionStateWatcher } from '../../../agent/infrastructure/watchers/GeminiSessionStateWatcher'
import { KimiWireStateWatcher } from '../../../agent/infrastructure/watchers/KimiWireStateWatcher'
import type { KimiWireUnobservableReason } from '../../../agent/infrastructure/watchers/KimiWireStateDetector'
import { PiSessionStateWatcher } from '../../../agent/infrastructure/watchers/PiSessionStateWatcher'
import type { PiUnobservableReason } from '../../../agent/infrastructure/watchers/PiSessionStateDetector'
import { SessionTurnStateWatcher } from '../../../agent/infrastructure/watchers/SessionTurnStateWatcher'
import { logSessionStateWatcherDiagnostics } from './sessionStateWatcherShared'

interface SessionFileStateWatcherOptions {
  provider: AgentProviderId
  sessionId: string
  filePath: string
  launchMode: AgentLaunchMode
  initialRead?: 'baseline' | 'live'
  onState: (
    sessionId: string,
    state: TerminalSessionState,
    options?: { hookEventName?: string; baseline?: boolean },
  ) => void
  onClaudeTranscript?: (
    record: Omit<ClaudeTranscriptObservation, 'sessionId' | 'providerSessionId' | 'generation'>,
  ) => void
  onUnavailable: (sessionId: string) => void
  onError: (error: unknown) => void
}

interface SessionFileStateWatcher {
  dispose: () => void
  start: () => void
  noteInteraction?: (data?: string) => void
}

type SessionFileStateWatcherFactory = (
  options: SessionFileStateWatcherOptions,
) => SessionFileStateWatcher

/**
 * How the session-state controller observes a provider. `session-file` resolves the provider's
 * session file and watches it; `provider-api` is OpenCode's session status API; `program-status`
 * reads the provider's OSC 7501 reports from its own terminal output; `none` starts nothing. A provider without an entry is a compile error, never a silent fallback.
 */
type SessionStateObservation =
  | { readonly kind: 'session-file'; readonly createWatcher: SessionFileStateWatcherFactory }
  | { readonly kind: 'provider-api' }
  /** The provider reports its own status over OSC 7501 in its PTY output, as `app`. */
  | { readonly kind: 'program-status'; readonly app: string }
  | { readonly kind: 'none' }

const createTurnStateWatcher: SessionFileStateWatcherFactory = options =>
  new SessionTurnStateWatcher({
    provider: options.provider,
    sessionId: options.sessionId,
    filePath: options.filePath,
    initialRead: options.initialRead ?? 'baseline',
    onState: options.onState,
    onClaudeTranscript: options.onClaudeTranscript,
    onError: options.onError,
  })

const SESSION_STATE_OBSERVATION: Readonly<Record<AgentProviderId, SessionStateObservation>> = {
  'claude-code': { kind: 'session-file', createWatcher: createTurnStateWatcher },
  codex: { kind: 'session-file', createWatcher: createTurnStateWatcher },
  opencode: { kind: 'provider-api' },
  gemini: {
    kind: 'session-file',
    createWatcher: options =>
      new GeminiSessionStateWatcher({
        sessionId: options.sessionId,
        filePath: options.filePath,
        launchMode: options.launchMode,
        onState: options.onState,
        onError: options.onError,
      }),
  },
  pi: {
    kind: 'session-file',
    createWatcher: options =>
      new PiSessionStateWatcher({
        sessionId: options.sessionId,
        filePath: options.filePath,
        onState: options.onState,
        onUnavailable: (sessionId, reason: PiUnobservableReason) => {
          logSessionStateWatcherDiagnostics('pi-session-unavailable', { sessionId, reason })
          options.onUnavailable(sessionId)
        },
        onError: options.onError,
      }),
  },
  kimi: {
    kind: 'session-file',
    createWatcher: options =>
      new KimiWireStateWatcher({
        sessionId: options.sessionId,
        filePath: options.filePath,
        onState: options.onState,
        onUnavailable: (sessionId, reason: KimiWireUnobservableReason) => {
          logSessionStateWatcherDiagnostics('kimi-wire-unavailable', { sessionId, reason })
          options.onUnavailable(sessionId)
        },
        onError: options.onError,
      }),
  },
  // agy pushes every transition on its own PTY when launched with AGY_CLI_OSC7501=on.
  antigravity: { kind: 'program-status', app: 'antigravity' },
}

export function resolveSessionStateObservationKind(
  provider: AgentProviderId,
): SessionStateObservation['kind'] {
  return SESSION_STATE_OBSERVATION[provider].kind
}

/** The OSC 7501 `app` a provider reports as, or `null` when it is observed another way. */
export function resolveProgramStatusApp(provider: AgentProviderId): string | null {
  const observation = SESSION_STATE_OBSERVATION[provider]
  return observation.kind === 'program-status' ? observation.app : null
}

/** Returns `null` when the provider is not observed through a session file. */
export function createSessionFileStateWatcher(
  options: SessionFileStateWatcherOptions,
): SessionFileStateWatcher | null {
  const observation = SESSION_STATE_OBSERVATION[options.provider]
  return observation.kind === 'session-file' ? observation.createWatcher(options) : null
}
