import type { AgentProviderId } from '../../../../shared/contracts/dto'

/**
 * How the session-state controller observes a provider. `session-file` resolves the provider's
 * session file and watches it with the agent's session-file watcher; `provider-api` is OpenCode's
 * session status API; `program-status` reads the provider's OSC 7501 reports from its own terminal
 * output; `none` starts nothing. A provider without an entry is a compile error, never a silent fallback.
 */
type SessionStateObservation =
  | { readonly kind: 'session-file' }
  | { readonly kind: 'provider-api' }
  /** The provider reports its own status over OSC 7501 in its PTY output, as `app`. */
  | { readonly kind: 'program-status'; readonly app: string }
  | { readonly kind: 'none' }

const SESSION_STATE_OBSERVATION: Readonly<Record<AgentProviderId, SessionStateObservation>> = {
  'claude-code': { kind: 'session-file' },
  codex: { kind: 'session-file' },
  opencode: { kind: 'provider-api' },
  pi: { kind: 'session-file' },
  kimi: { kind: 'session-file' },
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
