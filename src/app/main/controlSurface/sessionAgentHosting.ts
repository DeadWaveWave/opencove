import type { AgentRunState } from '../../../shared/contracts/dto/agentRunState'
import type { PtyStreamHub } from './ptyStream/ptyStreamHub'

/** What the Worker observes about an agent in one session. */
export interface SessionAgentObservation {
  /** Run state of an agent the Worker tracks in the session; null when it tracks none. */
  readonly agentState: AgentRunState | null
  /**
   * Whether the session has an agent activity entry (a provider seen through the PATH shim or its
   * hooks); undefined when it could not be read.
   */
  readonly activity?: boolean
}

/**
 * The one meaning of "this session hosts an agent", for every rule that asks (typing into a
 * terminal, the agent control level, the person's shell). An agent is hosted while its run state
 * is anything but `exited` (`unknown` included: a run starts there and returns there when
 * observation degrades) or while an activity entry exists. "None" is positive knowledge: no run
 * state that counts and an activity list that was read and has no entry. Anything else is unknown,
 * and a rule that exempts "no agent" must treat unknown as an agent.
 */
export function sessionAgentHosting(
  observation: SessionAgentObservation,
): 'agent' | 'none' | 'unknown' {
  if (
    (observation.agentState !== null && observation.agentState !== 'exited') ||
    observation.activity === true
  ) {
    return 'agent'
  }
  return observation.activity === false ? 'none' : 'unknown'
}

/** Reads the observation from the Worker's terminal hub. */
export function observeSessionAgent(
  hub: Pick<PtyStreamHub, 'observeAgentState' | 'listTerminalAgentActivityMetadata'>,
  sessionId: string,
): SessionAgentObservation {
  return {
    agentState: hub.observeAgentState(sessionId)?.state ?? null,
    activity: hub
      .listTerminalAgentActivityMetadata()
      .entries.some(entry => entry.sessionId === sessionId),
  }
}

/**
 * What the grant rules read as a terminal's agent activity: true with an activity entry; false
 * ("no agent", positive knowledge) only for a session whose activity this Worker observes (an
 * interactive bash or zsh it spawned with the shim); undefined (unknown) for every other session.
 */
export function observeTerminalAgentActivity(
  hub: Pick<PtyStreamHub, 'observeAgentState' | 'listTerminalAgentActivityMetadata'>,
  observation: { observedShell(sessionId: string): string | null } | undefined,
  sessionId: string,
): boolean | undefined {
  if (observeSessionAgent(hub, sessionId).activity === true) {
    return true
  }
  return observation?.observedShell(sessionId) ? false : undefined
}
