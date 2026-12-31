// @compat-file retired-gemini-agent-nodes

/** Gemini CLI was removed as an agent provider; data written before then still names it. */
const RETIRED_AGENT_PROVIDERS: ReadonlySet<string> = new Set(['gemini'])

export function isRetiredAgentProvider(value: unknown): boolean {
  return typeof value === 'string' && RETIRED_AGENT_PROVIDERS.has(value)
}
