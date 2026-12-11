/**
 * How much of OpenCove an agent may drive through its session grant. `collaborator` keeps the
 * canvas, runtime and coordination operations; `operator` adds configuration (plugins and the
 * settings a person can change in the GUI). Human-only actions stay unavailable at both levels.
 * Only a person can change this setting.
 */
export const AGENT_CONTROL_LEVELS = ['operator', 'collaborator'] as const
export type AgentControlLevel = (typeof AGENT_CONTROL_LEVELS)[number]

export function isAgentControlLevel(value: unknown): value is AgentControlLevel {
  return value === 'operator' || value === 'collaborator'
}

/**
 * New installs start at operator. A saved settings record that predates the key keeps the
 * policy it had (collaborator); an unreadable value never widens authority.
 */
export function normalizeAgentControlLevel(settings: Record<string, unknown>): AgentControlLevel {
  const value = settings.agentControlLevel
  if (isAgentControlLevel(value)) {
    return value
  }
  if (value !== undefined) {
    return 'collaborator'
  }
  // @compat settings-agent-control-level-default
  return Object.keys(settings).length > 0 ? 'collaborator' : 'operator'
}
