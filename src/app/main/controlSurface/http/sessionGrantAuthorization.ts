import { getControlSurfaceOperation } from '../../../../shared/contracts/controlSurface/operations'
import { operationReach } from '../../../../shared/contracts/controlSurface/operationReach'
import { createAppErrorDescriptor } from '../../../../shared/errors/appError'
import { canvasUnreachableDetails } from '../../../../shared/errors/canvasReachError'
import { sessionGrantRule } from './sessionGrantPolicy'
import type { SessionGrant } from './sessionGrantRegistry'

type GrantAuthority = Pick<SessionGrant, 'tier' | 'delegated'>

/** Policy denials keep their own reason; reach is checked last, so it never hides one. */
function denial(id: string, grant: GrantAuthority): { reason: string; canvas?: true } | null {
  const rule = sessionGrantRule(id)
  const op = getControlSurfaceOperation(id)
  if (rule.access === 'deny') {
    return { reason: rule.reason }
  }
  if (!op || op.scope === 'admin' || id.startsWith('worker.') || id.startsWith('auth.')) {
    return { reason: 'this action requires a human decision in OpenCove' }
  }
  if (grant.tier === 'read' && op.scope !== 'read') {
    return { reason: 'this credential permits read-only operations' }
  }
  if (grant.delegated && operationReach(id) === 'canvas') {
    return { reason: canvasUnreachableDetails(id).message, canvas: true }
  }
  return null
}

export function sessionGrantAccess(id: string, grant: GrantAuthority) {
  const denied = denial(id, grant)
  if (denied) {
    return { access: 'denied' as const, reason: denied.reason }
  }
  const rule = sessionGrantRule(id)
  return rule.access === 'constrained'
    ? { access: 'constrained' as const, reason: rule.reason, rejectedFields: rule.rejectedFields }
    : { access: 'allowed' as const }
}
export function sessionGrantAllowsOperation(id: string, grant: GrantAuthority): boolean {
  return denial(id, grant) === null
}
export function sessionGrantDeniedError(id: string, grant: GrantAuthority) {
  const denied = denial(id, grant)
  if (denied?.canvas) {
    return createAppErrorDescriptor('common.forbidden', { details: canvasUnreachableDetails(id) })
  }
  return createAppErrorDescriptor('common.forbidden', {
    details: {
      reason: 'operation_denied',
      operationId: id,
      message: `${id} is not available to agent terminals: ${sessionGrantAccess(id, grant).reason}.`,
    },
  })
}
