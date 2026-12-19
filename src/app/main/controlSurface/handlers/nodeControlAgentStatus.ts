import { projectAgentRunState } from '../../../../contexts/agent/application'
import {
  resolveObservedAgentStatus,
  type ObservedAgentStatus,
} from '../../../../contexts/workspace/domain'
import type { AgentRunSnapshot } from '../../../../shared/contracts/dto/agentRunState'

/**
 * The status an Agent's card shows for the Worker's run decision, by the same projection the
 * renderer applies to the state event it receives (`projectAgentRunState`, then
 * `resolveObservedAgentStatus`). Null with no decision, or one the renderer would not show.
 */
export function observedAgentStatusOf(
  snapshot: AgentRunSnapshot | null | undefined,
): ObservedAgentStatus | null {
  if (!snapshot) {
    return null
  }
  const event = projectAgentRunState(snapshot)
  if (event.observationUnavailable === true) {
    return null
  }
  return resolveObservedAgentStatus({ state: event.state, runState: snapshot.state })
}
