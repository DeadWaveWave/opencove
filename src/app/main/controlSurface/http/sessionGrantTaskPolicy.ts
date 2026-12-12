import { grantTargetRefusal } from '../../../../shared/errors/grantTargetRefusal'
import type { GrantCheckDeps } from './sessionGrantPolicy'

/**
 * Snapshot-dependent project/holder checks also run in every application CAS plan. A grant with
 * no node hosts no agent, so it never hears about the Operator level.
 */
export function checkTaskCallerIdentity(_payload: unknown, { grant }: GrantCheckDeps): void {
  if (!grant.nodeId) {
    throw grantTargetRefusal('claim_for_other_agent_not_started', 'task.claim')
  }
}
