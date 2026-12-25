import { create } from 'zustand'
import {
  advanceReply,
  EMPTY_REPLY,
  isReplyDelivered,
  isReplyTooLong,
  resolveReplyFailure,
  type ReplyEvent,
  type ReplyState,
} from './sessionReply'
import { sendAgentReply } from './sessionReplyApi'

/**
 * What you are typing to whom. It lives outside the field, which comes and goes with the pointer:
 * a half-typed message is still there when you return, and so is the answer to a sent one.
 */
export const useSessionReplyStore = create<{ replies: Readonly<Record<string, ReplyState>> }>(
  () => ({ replies: {} }),
)

function readReply(key: string): ReplyState {
  return useSessionReplyStore.getState().replies[key] ?? EMPTY_REPLY
}

export function dispatchReply(key: string, event: ReplyEvent): void {
  useSessionReplyStore.setState(({ replies }) => ({
    replies: { ...replies, [key]: advanceReply(replies[key] ?? EMPTY_REPLY, event) },
  }))
}

function forgetReply(key: string): void {
  useSessionReplyStore.setState(({ replies }) => {
    const { [key]: _forgotten, ...rest } = replies
    return { replies: rest }
  })
}

/** "Delivered" stays long enough to be read. */
const DELIVERED_MS = 1_600

/**
 * Sends the text once to each agent; every answer is settled on its own. Resolves to whether
 * everyone has it, once the field has said so and nobody has started the next message.
 */
export async function sendReply(key: string, nodeIds: readonly string[]): Promise<boolean> {
  const { text } = readReply(key)
  dispatchReply(key, { type: 'send', nodeIds })
  await Promise.all(
    nodeIds.map(async nodeId => {
      try {
        if (isReplyTooLong(text)) {
          dispatchReply(key, {
            type: 'settle',
            nodeId,
            delivery: { status: 'failed', failure: 'invalid' },
          })
          return
        }
        await sendAgentReply(nodeId, text)
        dispatchReply(key, { type: 'settle', nodeId, delivery: { status: 'delivered' } })
      } catch (error) {
        dispatchReply(key, {
          type: 'settle',
          nodeId,
          delivery: { status: 'failed', failure: resolveReplyFailure(error) },
        })
      }
    }),
  )
  if (!isReplyDelivered(readReply(key))) {
    return false
  }
  await new Promise(resolve => {
    window.setTimeout(resolve, DELIVERED_MS)
  })
  if (!isReplyDelivered(readReply(key))) {
    return false
  }
  forgetReply(key)
  return true
}
