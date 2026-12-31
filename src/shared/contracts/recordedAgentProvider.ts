import { AGENT_PROVIDER_DESCRIPTORS } from './agentProviderDescriptors'
import { isAgentProviderId, type AgentProviderId } from './dto/agent'

/** Agents OpenCove no longer has. None can be started; records of past runs still name them. */
const RETIRED_AGENT_PROVIDER_LABELS = { gemini: 'Gemini CLI' } as const

type RetiredAgentProviderId = keyof typeof RETIRED_AGENT_PROVIDER_LABELS

/**
 * The agent a record of a past run names: a session of a task, a run of a role, an archived window.
 * The record keeps this name when OpenCove drops the agent, because it tells what happened. Only an
 * `AgentProviderId` can be started, so whoever starts something from a record narrows it first.
 */
export type RecordedAgentProviderId = AgentProviderId | RetiredAgentProviderId

export function isRetiredAgentProviderId(value: unknown): value is RetiredAgentProviderId {
  return typeof value === 'string' && Object.hasOwn(RETIRED_AGENT_PROVIDER_LABELS, value)
}

export function isRecordedAgentProviderId(value: unknown): value is RecordedAgentProviderId {
  return isAgentProviderId(value) || isRetiredAgentProviderId(value)
}

export function recordedAgentProviderLabel(provider: RecordedAgentProviderId): string {
  return isAgentProviderId(provider)
    ? AGENT_PROVIDER_DESCRIPTORS[provider].label
    : RETIRED_AGENT_PROVIDER_LABELS[provider]
}
