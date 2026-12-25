import { readInstalledAgents } from '@contexts/agent/presentation/renderer'
import {
  normalizeSelectableAgentProviderOrder,
  resolveDefaultFirstAgentProviderOrder,
  type AgentSettings,
} from '@contexts/settings/domain'

/**
 * A first start makes an installed agent the default: the first one in the app's own order, which
 * is Codex where it is there. The window is already open while this looks, and every choice of a
 * default writes a new order, so one made meanwhile is seen and stays.
 */
export async function adoptInstalledAgent(
  { agentProviderOrder, defaultProvider }: AgentSettings,
  setAgentSettings: React.Dispatch<React.SetStateAction<AgentSettings>>,
): Promise<void> {
  const installed = await readInstalledAgents()
  const provider = normalizeSelectableAgentProviderOrder(agentProviderOrder).find(candidate =>
    installed.includes(candidate),
  )
  if (!provider || provider === defaultProvider) {
    return
  }
  setAgentSettings(current =>
    current.agentProviderOrder === agentProviderOrder
      ? {
          ...current,
          defaultProvider: provider,
          agentProviderOrder: resolveDefaultFirstAgentProviderOrder(agentProviderOrder, provider),
        }
      : current,
  )
}
