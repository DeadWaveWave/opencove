import type { AgentProviderId } from '../../../../shared/contracts/dto'
import type {
  AgentSessionFileWatchRequest,
  AgentSessionStateWatcher,
} from '../../application/ports/AgentSessionObservation'
import { KimiWireStateWatcher } from './KimiWireStateWatcher'
import type { KimiWireUnobservableReason } from './KimiWireStateDetector'
import { PiSessionStateWatcher } from './PiSessionStateWatcher'
import type { PiUnobservableReason } from './PiSessionStateDetector'
import { SessionTurnStateWatcher } from './SessionTurnStateWatcher'

type SessionFileStateWatcherFactory = (
  request: AgentSessionFileWatchRequest,
) => AgentSessionStateWatcher

const createTurnStateWatcher: SessionFileStateWatcherFactory = request =>
  new SessionTurnStateWatcher({
    provider: request.provider,
    sessionId: request.sessionId,
    filePath: request.filePath,
    initialRead: request.initialRead ?? 'baseline',
    onState: request.onState,
    onClaudeTranscript: request.onClaudeTranscript,
    onError: request.onError,
  })

/**
 * The session-file watcher of each provider, or `null` for a provider observed another way
 * (OpenCode's session API, agy's OSC 7501 reports). A provider without an entry is a compile error.
 */
const SESSION_FILE_STATE_WATCHERS: Readonly<
  Record<AgentProviderId, SessionFileStateWatcherFactory | null>
> = {
  'claude-code': createTurnStateWatcher,
  codex: createTurnStateWatcher,
  opencode: null,
  pi: request =>
    new PiSessionStateWatcher({
      sessionId: request.sessionId,
      filePath: request.filePath,
      onState: request.onState,
      onUnavailable: (sessionId, reason: PiUnobservableReason) => {
        request.onUnavailable(sessionId, { event: 'pi-session-unavailable', reason })
      },
      onError: request.onError,
    }),
  kimi: request =>
    new KimiWireStateWatcher({
      sessionId: request.sessionId,
      filePath: request.filePath,
      onState: request.onState,
      onUnavailable: (sessionId, reason: KimiWireUnobservableReason) => {
        request.onUnavailable(sessionId, { event: 'kimi-wire-unavailable', reason })
      },
      onError: request.onError,
    }),
  antigravity: null,
}

/** Returns `null` when the provider is not observed through a session file. */
export function createSessionFileStateWatcher(
  request: AgentSessionFileWatchRequest,
): AgentSessionStateWatcher | null {
  return SESSION_FILE_STATE_WATCHERS[request.provider]?.(request) ?? null
}
