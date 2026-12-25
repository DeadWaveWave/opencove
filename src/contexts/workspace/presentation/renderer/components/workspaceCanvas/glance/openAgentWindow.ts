import { acknowledgeAgent } from '@app/renderer/appStatePort/agentAttentionPort'
import { useAppState } from '@app/renderer/appStatePort/appStatePort'

/** Flies to the agent and puts the cursor in its terminal, like every other way to an agent. */
export function openAgentWindow(nodeId: string): void {
  const { activeWorkspaceId, setFocusRequest } = useAppState.getState()
  if (activeWorkspaceId === null) {
    return
  }
  acknowledgeAgent(activeWorkspaceId, nodeId)
  setFocusRequest(previous => ({
    kind: 'node',
    workspaceId: activeWorkspaceId,
    nodeId,
    sequence: (previous?.sequence ?? 0) + 1,
    focusInput: true,
  }))
}
