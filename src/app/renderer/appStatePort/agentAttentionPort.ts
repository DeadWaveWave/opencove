import { useSyncExternalStore } from 'react'

/** What context presentation may know of the agents that ended a turn you have not answered. */
interface AgentAttentionPortStore {
  getState(): {
    notifications: readonly { nodeId: string }[]
    acknowledgeNode: (workspaceId: string, nodeId: string) => void
  }
  subscribe(listener: () => void): () => void
}

const NOBODY_WAITS: AgentAttentionPortStore = {
  getState: () => ({ notifications: [], acknowledgeNode: () => undefined }),
  subscribe: () => () => undefined,
}

let boundStore = NOBODY_WAITS

/** The shell owns the list and binds it once, like the app state port. */
export function bindAgentAttentionPort(store: AgentAttentionPortStore): void {
  boundStore = store
}

/** The agent ended a turn and nobody went to it yet. */
export function useIsAgentUnanswered(nodeId: string): boolean {
  return useSyncExternalStore(boundStore.subscribe, () =>
    boundStore.getState().notifications.some(item => item.nodeId === nodeId),
  )
}

/** You go to the agent: whatever it told you is answered. */
export function acknowledgeAgent(workspaceId: string, nodeId: string): void {
  boundStore.getState().acknowledgeNode(workspaceId, nodeId)
}
