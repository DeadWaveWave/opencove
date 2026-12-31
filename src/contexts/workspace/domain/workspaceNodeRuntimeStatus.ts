import { hasLiveTerminalAgentOverlay, type PresentableNodeData } from './workspaceNodePresentation'
import type { WorkspaceNodeKind } from './workspaceNodeSizing'

/** The live run state a running Agent reports: what its card, header and sidebar show. */
export type ObservedAgentStatus = 'running' | 'waiting' | 'standby' | 'exited'

/**
 * The fields of a window its runtime status is read from. `status` is the durable one (set at
 * launch, on a failed launch and at the end); the observation and the overlay are the live run
 * state, which only the renderer holds on the node and the Worker reads from its run registry.
 */
export interface RuntimeStatusNodeData<S extends string = string> extends PresentableNodeData {
  status?: S | null
  agentOverlay?: { activity?: { phase?: string } | null; status?: S | null } | null
  agentRuntimeObservation?: { status?: S | null } | null
}

/** Whether a window of the kind is itself an Agent's window, whose run is observed while it runs. */
const IS_AGENT_WINDOW: Record<WorkspaceNodeKind, boolean> = {
  agent: true,
  terminal: false,
  task: false,
  note: false,
  role: false,
  image: false,
  document: false,
  folder: false,
  website: false,
  plugin: false,
}

/** A terminal is observable only while its Agent overlay is live; an Agent window while it runs. */
export function canObserveAgentRunState(data: RuntimeStatusNodeData): boolean {
  return (
    hasLiveTerminalAgentOverlay(data) ||
    (IS_AGENT_WINDOW[data.kind] &&
      data.status !== 'failed' &&
      data.status !== 'stopped' &&
      data.status !== 'exited')
  )
}

/**
 * A window's runtime status as it is shown: the live run state while an Agent runs in it (that it
 * waits for an approval or an answer lives only there), otherwise the durable status. The Agent
 * chrome, the sidebar, the task card, Arrange and the close shortcut read it from here, so GUI and
 * CLI agree.
 */
export function resolveLiveRuntimeStatus<S extends string>(
  data: RuntimeStatusNodeData<S>,
): S | null {
  if (!canObserveAgentRunState(data)) {
    return data.status ?? null
  }
  return data.agentRuntimeObservation?.status ?? data.agentOverlay?.status ?? data.status ?? null
}

/** Whether an Agent runs in the window now, at work or not: its session is there and has not ended. */
export function hostsRunningAgent(data: RuntimeStatusNodeData & { sessionId: string }): boolean {
  return (
    data.sessionId !== '' &&
    canObserveAgentRunState(data) &&
    resolveLiveRuntimeStatus(data) !== 'exited'
  )
}

/** A run that is still under way: the Agent works, or waits for an answer or an approval. */
export type UnfinishedAgentRun = 'running' | 'waiting'

/** The unfinished run a window holds, which ends with the window; null when nothing is lost. */
export function resolveUnfinishedAgentRun(data: RuntimeStatusNodeData): UnfinishedAgentRun | null {
  if (!canObserveAgentRunState(data)) {
    return null
  }
  const status = resolveLiveRuntimeStatus(data)
  return status === 'running' || status === 'waiting' ? status : null
}

/**
 * The status an observed run state shows. `state` is the session's label (the Worker's
 * `projectAgentRunState`); `runState` the Worker's decision, which alone says the run exited.
 */
export function resolveObservedAgentStatus(input: {
  state: 'working' | 'waiting' | 'standby'
  runState?: string | null
}): ObservedAgentStatus {
  if (input.runState === 'exited') {
    return 'exited'
  }
  return input.state === 'standby' ? 'standby' : input.state === 'waiting' ? 'waiting' : 'running'
}
