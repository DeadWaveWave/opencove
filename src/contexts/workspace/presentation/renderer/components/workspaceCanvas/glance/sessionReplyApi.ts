import type { AgentPromptResult } from '@shared/contracts/dto/agentPrompt'

/**
 * Less than the 15 s the app waits for the Worker. Its answer says whether the message was entered;
 * without one nobody could tell whether to send it again.
 */
const DELIVERY_TIMEOUT_MS = 12_000

/** Resolves when the agent took the message in; a working agent gets it added to its turn. */
export async function sendAgentReply(nodeId: string, text: string): Promise<void> {
  await window.opencoveApi.controlSurface.invoke<AgentPromptResult>({
    kind: 'command',
    id: 'agent.prompt',
    payload: { nodeId, text, whenBusy: 'steer', timeoutMs: DELIVERY_TIMEOUT_MS },
  })
}
