import type { WorkspaceNodeKind } from './workspaceNodeSizing'

/** The fields that decide how a window presents: its durable kind and a live Agent overlay. */
export interface PresentableNodeData {
  kind: WorkspaceNodeKind
  /** Live runtime projection only the renderer observes; a durable record never carries it. */
  agentOverlay?: {
    activity?: { phase?: string } | null
    status?: string | null
  } | null
  /** Live Agent run status observed from the Worker or provider hooks/session files. */
  agentRuntimeObservation?: { status?: string | null } | null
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

/**
 * Maps a Worker `AgentRunSnapshot['state']` to the runtime status vocabulary used by cards and
 * arrange ranking (`working` -> `running`). Unknown states return `null` so durable status stands.
 */
export function agentRunStateToRuntimeStatus(
  state: string | null | undefined,
): 'running' | 'waiting' | 'standby' | 'exited' | null {
  if (state === 'working') {
    return 'running'
  }
  if (state === 'waiting' || state === 'standby' || state === 'exited') {
    return state
  }
  return null
}

const OBSERVABLE_AGENT_RUN_KIND: Record<
  WorkspaceNodeKind,
  (data: PresentableNodeData & { status?: string | null }) => boolean
> = {
  agent: data => data.status !== 'failed' && data.status !== 'stopped' && data.status !== 'exited',
  terminal: hasLiveTerminalAgentOverlay,
  task: () => false,
  note: () => false,
  role: () => false,
  image: () => false,
  document: () => false,
  folder: () => false,
  website: () => false,
  plugin: () => false,
}

/**
 * Effective runtime status for a card presenting as an Agent (dedicated Agent or terminal with a
 * live Agent overlay). Matches `resolveAgentPresentation`: terminal/failed/stopped/exited Agent
 * windows keep their durable PTY status ahead of any stale hook/file observation.
 */
export function resolvePresentedAgentStatus(
  data: PresentableNodeData & { status?: string | null },
): string | null {
  if (!OBSERVABLE_AGENT_RUN_KIND[data.kind](data)) {
    return data.status ?? null
  }
  return data.agentRuntimeObservation?.status ?? data.agentOverlay?.status ?? data.status ?? null
}
