import {
  AGENT_PROVIDER_DESCRIPTORS,
  type AgentProviderStaticDescriptor,
} from '../../../shared/contracts/agentProviderDescriptors'
import type { AgentProviderId } from '../../../shared/contracts/dto'

/**
 * The generated title of an agent window: the provider's short name, then what the agent is for.
 * The canvas and the Worker both call this, so an agent started for a task from either side
 * carries the same title.
 */
export function providerTitlePrefix(provider: AgentProviderId): string {
  // An unexpected provider id keeps the historical 'codex' prefix instead of throwing while rendering.
  const descriptor: AgentProviderStaticDescriptor | undefined = AGENT_PROVIDER_DESCRIPTORS[provider]
  return descriptor?.titlePrefix ?? AGENT_PROVIDER_DESCRIPTORS.codex.titlePrefix
}

export function buildAgentNodeTitle(provider: AgentProviderId, label: string | null): string {
  const normalizedLabel = label?.trim() ?? ''
  if (normalizedLabel.length === 0) {
    return providerTitlePrefix(provider)
  }

  return `${providerTitlePrefix(provider)} · ${normalizedLabel}`
}
