import { grantTargetRefusal } from '../../../../shared/errors/grantTargetRefusal'
import type { GrantCheckDeps } from './sessionGrantPolicy'

/** Snapshot-dependent project/holder checks also run in every application CAS plan. */
export function checkTaskCallerIdentity(_payload: unknown, { grant }: GrantCheckDeps): void {
  if (!grant.nodeId) {
    throw grantTargetRefusal('claim_for_other_agent', 'task.claim')
  }
}
