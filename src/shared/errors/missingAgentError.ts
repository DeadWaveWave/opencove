import { AGENT_PROVIDER_DESCRIPTORS } from '../contracts/agentProviderDescriptors'
import { AGENT_PROVIDER_IDS } from '../contracts/dto/agent'

/** What to say of an agent that could not start because its program is not installed; else null. */
export function missingAgentMessage(error: {
  code: string
  details?: unknown
}):
  | { key: 'messages.agentNotFound'; params: { agent: string } }
  | { key: 'messages.unnamedAgentNotFound'; params?: undefined }
  | null {
  const details = error.details as { reason?: unknown; provider?: unknown } | undefined
  if (error.code !== 'agent.launch_failed' || details?.reason !== 'executable_not_found') {
    return null
  }
  const provider = AGENT_PROVIDER_IDS.find(id => id === details.provider)
  return provider
    ? {
        key: 'messages.agentNotFound',
        params: { agent: AGENT_PROVIDER_DESCRIPTORS[provider].label },
      }
    : { key: 'messages.unnamedAgentNotFound' }
}
