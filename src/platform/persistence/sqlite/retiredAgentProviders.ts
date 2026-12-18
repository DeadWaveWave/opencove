// @compat-file retired-gemini-agent-nodes

/** Gemini CLI was removed as an agent provider; data written before then still names it. */
const RETIRED_AGENT_PROVIDERS: ReadonlySet<string> = new Set(['gemini'])

function isRetiredProvider(value: unknown): boolean {
  return typeof value === 'string' && RETIRED_AGENT_PROVIDERS.has(value)
}

/**
 * An agent window of a removed provider is read back as a plain terminal window in the same place,
 * and a terminal's hint naming a removed provider is dropped, so nothing on the canvas refers to a
 * provider OpenCove no longer has.
 */
export function retireRemovedAgentProvider<
  TNode extends {
    kind: string
    agent: unknown
    terminalProviderHint: string | null
    sidebarSortOrder: number | null
  },
>(node: TNode): TNode {
  const hint = isRetiredProvider(node.terminalProviderHint) ? null : node.terminalProviderHint
  const agentProvider =
    node.agent && typeof node.agent === 'object'
      ? (node.agent as { provider?: unknown }).provider
      : undefined
  if (!isRetiredProvider(agentProvider)) {
    return hint === node.terminalProviderHint ? node : { ...node, terminalProviderHint: hint }
  }
  return {
    ...node,
    kind: 'terminal',
    agent: null,
    sidebarSortOrder: null,
    terminalProviderHint: hint,
  }
}
