import type {
  AgentLaunchMode,
  AgentProviderId,
  TerminalSessionState,
} from '../../../../shared/contracts/dto'
import type { ClaudeTranscriptObservation } from '../../../../shared/runtime/agentHook/claudeTranscript'

export interface AgentSessionStateWatcher {
  start: () => void
  dispose: () => void
  noteInteraction?: (data?: string) => void
}

export interface AgentSessionFileWatchRequest {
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
  /** The file cannot be observed; `diagnostic` names why, for terminal diagnostics logs. */
  onUnavailable: (sessionId: string, diagnostic?: { event: string; reason: string }) => void
  onError: (error: unknown) => void
}

export interface AgentProviderApiWatchRequest {
  sessionId: string
  opencodeSessionId: string
  baseUrl: string
  cwd: string
  launchMode: AgentLaunchMode
  onState: (
    sessionId: string,
    state: TerminalSessionState,
    options?: { hookEventName?: string; degraded?: boolean },
  ) => void
  onError?: (error: unknown) => void
}

/**
 * How a running agent session is found and watched: its resume id, its session file, and the
 * provider's own state reports. Implemented by the agent infrastructure and handed to the PTY
 * runtime by the composition root.
 */
export interface AgentSessionObservation {
  locateResumeSessionId: (input: {
    provider: AgentProviderId
    cwd: string
    startedAtMs: number
    timeoutMs?: number
  }) => Promise<string | null>
  findOpenCodeSessionId: (input: {
    baseUrl: string
    cwd: string
    startedAtMs: number
  }) => Promise<string | null>
  resolveSessionFilePath: (input: {
    provider: AgentProviderId
    cwd: string
    sessionId: string
    startedAtMs: number
    timeoutMs?: number
  }) => Promise<string | null>
  /** OpenCode's session status API. */
  createProviderApiWatcher: (request: AgentProviderApiWatchRequest) => AgentSessionStateWatcher
  /** Returns `null` when the provider is not observed through a session file. */
  createSessionFileWatcher: (
    request: AgentSessionFileWatchRequest,
  ) => AgentSessionStateWatcher | null
}
