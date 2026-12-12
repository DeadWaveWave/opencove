/**
 * How much of OpenCove an agent may drive through its session grant. `collaborator` keeps the
 * canvas, runtime and coordination operations; `operator` adds everything else a person can do
 * in the app: configuration (settings, plugins) and the `human` class (projects, remote
 * connections, the Worker, Browser Access, typing into any window). An operator-level agent can
 * change this setting; a collaborator cannot.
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
