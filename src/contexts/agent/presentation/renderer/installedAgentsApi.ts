import type { AgentProviderId } from '@shared/contracts/dto'

/** The agents that are installed where this window starts them; none when it cannot tell. */
export async function readInstalledAgents(): Promise<readonly AgentProviderId[]> {
  try {
    return (await window.opencoveApi.agent.listInstalledProviders()).providers
  } catch {
    return []
  }
}
