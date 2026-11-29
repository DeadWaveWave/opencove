import {
  clearResumeSessionBinding,
  isResumeSessionBindingVerified,
} from '../../../../contexts/agent/domain/agentResumeBinding'
import type { NormalizedPersistedNode, PersistedAgentLike } from './sessionPrepareOrReviveShared'
import { resolvePendingResumeSessionId } from './sessionPrepareOrReviveResumeBinding'

/** Owned bindings bypass all transcript heuristics; legacy discovery remains unchanged. */
export async function resolvePreparationAgentBinding(
  node: NormalizedPersistedNode,
  agent: PersistedAgentLike,
  isConversationResumable: boolean,
  owned: boolean,
): Promise<PersistedAgentLike> {
  const resolvedPendingResumeSessionId =
    !owned && isConversationResumable && !isResumeSessionBindingVerified(agent)
      ? await resolvePendingResumeSessionId(node, agent)
      : null
  return resolvedPendingResumeSessionId
    ? {
        ...agent,
        resumeSessionId: resolvedPendingResumeSessionId,
        resumeSessionIdVerified: true,
      }
    : isResumeSessionBindingVerified(agent)
      ? agent
      : {
          ...agent,
          ...clearResumeSessionBinding(),
        }
}
