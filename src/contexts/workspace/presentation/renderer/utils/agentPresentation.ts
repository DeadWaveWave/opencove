import type { AgentProvider } from '@contexts/settings/domain/agentSettings'
import type { AgentRuntimeObservation, AgentRuntimeStatus, TerminalNodeData } from '../types'
import {
  canObserveAgentRunState,
  resolveLiveRuntimeStatus,
} from '@contexts/workspace/domain/workspaceNodeRuntimeStatus'

/** One projection for Agent chrome, action availability and sidebar status. */
export function resolveAgentPresentation(data: TerminalNodeData): {
  isAgent: boolean
  status: AgentRuntimeStatus | null
  observation: AgentRuntimeObservation | null
} {
  const isAgent = data.kind === 'agent' || canObserveAgentRunState(data)
  if (!isAgent) {
    return { isAgent, status: null, observation: null }
  }

  // Historical terminal bindings are not live presentation. Dedicated Agent windows
  // still show their PTY terminal state ahead of any stale hook/file observation.
  if (!canObserveAgentRunState(data)) {
    return {
      isAgent,
      status: data.status,
      observation: null,
    }
  }

  const observation = data.agentRuntimeObservation ?? null
  return {
    isAgent,
    status: resolveLiveRuntimeStatus<AgentRuntimeStatus>(data),
    observation,
  }
}

/** The provider whose mark a window shows, or null when it doesn't present as an Agent. */
export function resolveAgentPresentationProvider(data: TerminalNodeData): AgentProvider | null {
  if (data.kind === 'agent') {
    return data.agent?.provider ?? null
  }
  if (!resolveAgentPresentation(data).isAgent) {
    return null
  }
  return data.agentOverlay?.provider ?? data.terminalAgentBinding?.provider ?? null
}

// The kind a window is sized, arranged and coloured as is a domain rule the Worker shares.
export { resolvePresentedNodeKind } from '@contexts/workspace/domain/workspaceNodePresentation'
