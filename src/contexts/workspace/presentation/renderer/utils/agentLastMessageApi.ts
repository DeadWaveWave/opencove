const READ_MAX_ATTEMPTS = 5
const READ_RETRY_MS = 220

type ReadLastMessageInput = Parameters<typeof window.opencoveApi.agent.readLastMessage>[0]

/**
 * The agent's last reply, or an empty string. The provider writes it to its session file a moment
 * after the turn ends, so an empty answer is asked for again a few times.
 */
export async function readLastAgentMessageWithRetry(
  payload: ReadLastMessageInput,
  attempt = 1,
): Promise<string> {
  const result = await window.opencoveApi.agent.readLastMessage(payload)
  const message = typeof result.message === 'string' ? result.message.trim() : ''
  if (message.length > 0 || attempt >= READ_MAX_ATTEMPTS) {
    return message
  }

  await new Promise(resolve => {
    window.setTimeout(resolve, READ_RETRY_MS)
  })
  return await readLastAgentMessageWithRetry(payload, attempt + 1)
}

/**
 * What the agent itself reported with the end of this very turn, which may be nothing; null when no
 * such report was kept. Ask here first: right after a turn the session file can still end with an
 * older reply, and every reading goes through the whole file.
 */
export async function readTurnReply(nodeId: string, turnId: string): Promise<string | null> {
  try {
    const { message } = await window.opencoveApi.controlSurface.invoke<{ message: string }>({
      kind: 'query',
      id: 'agent.finalMessage',
      payload: { nodeId, turnId },
    })
    return message
  } catch {
    return null
  }
}
