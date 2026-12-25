import { create } from 'zustand'
import type { TerminalNodeData } from '../../../types'
import { readLastAgentMessageWithRetry, readTurnReply } from '../../../utils/agentLastMessageApi'
import { resolveAgentTreatedActionContext } from '../../../utils/terminalAgentOverlay'
import { toPlainReply } from './plainReply'

/** Reading a reply opens the provider's session file; a canvas full of agents reads a few at once. */
const MAX_PARALLEL_READS = 3

interface AgentReply {
  /** The turn the reply ended; another turn is another reply. */
  turnKey: string
  text: string | null
}

/** Transient: what each agent said last, read once per ended turn and never polled. */
export const useAgentReplyStore = create<{ replies: Readonly<Record<string, AgentReply>> }>(() => ({
  replies: {},
}))

const pendingReads: (() => Promise<void>)[] = []
let activeReads = 0

function startNextReads(): void {
  while (activeReads < MAX_PARALLEL_READS) {
    const read = pendingReads.shift()
    if (!read) {
      return
    }
    activeReads += 1
    void read().finally(() => {
      activeReads -= 1
      startNextReads()
    })
  }
}

/** `turnId` is null for a turn that ended before this session, as with a resumed agent. */
export function requestAgentReply(
  nodeId: string,
  turnKey: string,
  turnId: string | null,
  data: TerminalNodeData,
): void {
  if (useAgentReplyStore.getState().replies[nodeId]?.turnKey === turnKey) {
    return
  }
  const context = resolveAgentTreatedActionContext({ data })
  if (!context) {
    return
  }
  const write = (text: string | null): void =>
    useAgentReplyStore.setState(state => ({
      replies: { ...state.replies, [nodeId]: { turnKey, text } },
    }))
  write(null)
  pendingReads.push(async () => {
    const isCurrent = (): boolean =>
      useAgentReplyStore.getState().replies[nodeId]?.turnKey === turnKey
    if (!isCurrent()) {
      return
    }
    // A reply that cannot be read stays null: the card shows the end of the screen instead.
    const message =
      (turnId === null ? null : await readTurnReply(nodeId, turnId)) ??
      (await readLastAgentMessageWithRetry({
        sessionId: data.agent ? data.sessionId || null : null,
        provider: context.provider,
        cwd: context.cwd,
        startedAt: context.startedAt,
        resumeSessionId: context.resumeSessionId,
      }).catch(() => ''))
    if (message && isCurrent()) {
      write(toPlainReply(message))
    }
  })
  startNextReads()
}
