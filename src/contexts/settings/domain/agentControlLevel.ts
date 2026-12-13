/**
 * How much of OpenCove an agent may drive through its session grant. `collaborator` keeps the
 * canvas, runtime and coordination operations; `operator` adds everything else a person can do
 * in the app: configuration (settings, plugins) and the `human` class (projects, remote
 * connections, Browser Access, typing into any window) and, while `agentWorkerAccess` is on, the
 * Worker itself. An operator-level agent can change this setting; a collaborator cannot.
 */
export const AGENT_CONTROL_LEVELS = ['operator', 'collaborator'] as const
export type AgentControlLevel = (typeof AGENT_CONTROL_LEVELS)[number]

export function isAgentControlLevel(value: unknown): value is AgentControlLevel {
  return value === 'operator' || value === 'collaborator'
}

/**
 * Every install starts at operator until a level is chosen in Settings, whether or not its
 * saved settings predate the key. A value that is present but unreadable never widens authority.
 */
export function normalizeAgentControlLevel(settings: Record<string, unknown>): AgentControlLevel {
  const value = settings.agentControlLevel
  if (isAgentControlLevel(value)) {
    return value
  }
  return value === undefined ? 'operator' : 'collaborator'
}

/**
 * Whether an Operator-level agent may also manage the Worker itself: its configuration, its
 * shutdown, Browser Access and web session tickets. On until a person turns it off, whether or
 * not the saved settings predate the key; a value that is present but unreadable never widens
 * authority. An agent may turn it off; only a person turns it on.
 */
export function normalizeAgentWorkerAccess(settings: Record<string, unknown>): boolean {
  const value = settings.agentWorkerAccess
  return value === undefined ? true : value === true
}

/**
 * Whether the saved settings let an agent open a Web session: the Operator level with the Worker
 * setting on. A Web session acts as the person, so the Worker ends the ones an agent opened as
 * soon as this turns false.
 */
export function agentsMayOpenWebSessions(settings: unknown): boolean {
  const saved =
    settings && typeof settings === 'object' && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : {}
  return normalizeAgentControlLevel(saved) === 'operator' && normalizeAgentWorkerAccess(saved)
}
