import type { WorkspaceNodeKind } from './workspaceNodeSizing'

/** The fields that decide how a window presents: its durable kind and a live Agent overlay. */
export interface PresentableNodeData {
  kind: WorkspaceNodeKind
  /** Live runtime projection only the renderer observes; a durable record never carries it. */
  agentOverlay?: { activity?: { phase?: string } | null } | null
}

/** A terminal whose Agent overlay has not exited presents as an Agent. */
export function hasLiveTerminalAgentOverlay(data: PresentableNodeData): boolean {
  return (
    data.kind === 'terminal' &&
    Boolean(data.agentOverlay) &&
    data.agentOverlay?.activity?.phase !== 'exited'
  )
}

/**
 * The kind a window is sized, arranged and coloured as. Whatever presents as an Agent is one: a
 * terminal running a live Agent overlay keeps its durable `kind` (MULTI_CLIENT_ARCHITECTURE.md).
 */
export function resolvePresentedNodeKind(data: PresentableNodeData): WorkspaceNodeKind {
  return hasLiveTerminalAgentOverlay(data) ? 'agent' : data.kind
}
