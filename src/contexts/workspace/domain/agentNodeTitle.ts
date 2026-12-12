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

/** The longest generated title of an agent started with only a prompt, `…` included. */
export const AGENT_PROMPT_TITLE_MAX = 60

/**
 * The title of an agent started with a prompt and no task or title: the prompt's first line, cut
 * at a word boundary to at most `AGENT_PROMPT_TITLE_MAX` characters, with `…` when cut. The Worker
 * titles such an agent with this; a task's agent keeps "<provider> · <task title>".
 */
export function agentPromptTitle(prompt: string): string {
  const line =
    prompt
      .split(/\r?\n/)
      .map(text => text.trim())
      .find(text => text.length > 0) ?? ''
  const chars = Array.from(line)
  if (chars.length <= AGENT_PROMPT_TITLE_MAX) {
    return line
  }
  const room = AGENT_PROMPT_TITLE_MAX - 1
  const head = chars.slice(0, room)
  // A cut right before a space keeps the whole last word; otherwise drop the partial word.
  const lastSpace = /\s/.test(chars[room]) ? room : head.findLastIndex(char => /\s/.test(char))
  const kept = lastSpace > 0 ? head.slice(0, lastSpace) : head
  return `${kept.join('').trimEnd()}…`
}
