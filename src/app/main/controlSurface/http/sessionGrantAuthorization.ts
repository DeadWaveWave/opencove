import { getControlSurfaceOperation } from '../../../../shared/contracts/controlSurface/operations'
import { operationReach } from '../../../../shared/contracts/controlSurface/operationReach'
import { createAppErrorDescriptor } from '../../../../shared/errors/appError'
import { canvasUnreachableDetails } from '../../../../shared/errors/canvasReachError'
import { operationClass } from './operationClasses'
import { sessionGrantRule, type GrantDenialRequirement } from './sessionGrantPolicy'
import type { SessionGrant } from './sessionGrantRegistry'
import type { GrantControl } from './sessionGrantControlLevel'

type GrantAuthority = Pick<SessionGrant, 'tier' | 'delegated'>
type Denial = { reason: string; requires?: GrantDenialRequirement; canvas?: true }

const COLLABORATOR: GrantControl = { level: 'collaborator', setting: null }

/**
 * The Operator level is offered only to a caller positively known to host an agent while the
 * setting is below it. A caller it would not reach (a plain terminal, anything in doubt, or the
 * setting already at Operator) is told why and what a person can do instead.
 */
function scopedReason(denied: Denial, control: GrantControl): string {
  return denied.requires === 'operator_level' &&
    (control.setting === 'operator' || control.hostsAgent !== true)
    ? plainTerminal(denied, control)
      ? 'it needs the Operator agent control level, which applies only to a terminal running an agent; a plain terminal stays at Collaborator, so a person can do this in OpenCove or with their own CLI outside OpenCove terminals'
      : 'it needs the Operator agent control level, which applies only to an agent running on a canvas this Worker owns; this session stays at Collaborator, so a person can do this in OpenCove'
    : denied.reason
}

/**
 * A level refusal of a terminal positively known to run no agent (a person's plain shell): it is
 * not called an agent terminal. Unknown facts keep the agent wording, since an agent may be there.
 */
function plainTerminal(denied: Denial | null, control: GrantControl): boolean {
  return denied?.requires === 'operator_level' && control.hostsAgent === false
}

/** Policy denials keep their own reason; reach is checked last, so it never hides one. */
function denial(id: string, grant: GrantAuthority, control: GrantControl): Denial | null {
  const rule = sessionGrantRule(id, control.level, control.workerAccess === true)
  const op = getControlSurfaceOperation(id)
  if (rule.access === 'deny') {
    return { reason: rule.reason, requires: rule.requires }
  }
  // Ceiling independent of the class table: an admin operation is reachable only at the
  // Operator level, and only as a `configure` or `human` operation.
  const adminClass = operationClass(id)
  const operatorAdmin =
    control.level === 'operator' && (adminClass === 'configure' || adminClass === 'human')
  if (!op || (op.scope === 'admin' && !operatorAdmin)) {
    return { reason: 'this action requires a human decision in OpenCove', requires: 'person' }
  }
  if (grant.tier === 'read' && op.scope !== 'read') {
    return { reason: 'this credential permits read-only operations' }
  }
  if (grant.delegated && operationReach(id) === 'canvas') {
    return { reason: canvasUnreachableDetails(id).message, canvas: true }
  }
  return null
}

export function sessionGrantAccess(
  id: string,
  grant: GrantAuthority,
  control: GrantControl = COLLABORATOR,
) {
  const denied = denial(id, grant, control)
  if (denied) {
    return { access: 'denied' as const, reason: scopedReason(denied, control) }
  }
  const rule = sessionGrantRule(id, control.level, control.workerAccess === true)
  return rule.access === 'constrained'
    ? { access: 'constrained' as const, reason: rule.reason, rejectedFields: rule.rejectedFields }
    : { access: 'allowed' as const }
}
export function sessionGrantAllowsOperation(
  id: string,
  grant: GrantAuthority,
  control: GrantControl = COLLABORATOR,
): boolean {
  return denial(id, grant, control) === null
}
export function sessionGrantDeniedError(
  id: string,
  grant: GrantAuthority,
  control: GrantControl = COLLABORATOR,
) {
  const denied = denial(id, grant, control)
  if (denied?.canvas) {
    return createAppErrorDescriptor('common.forbidden', { details: canvasUnreachableDetails(id) })
  }
  return createAppErrorDescriptor('common.forbidden', {
    details: {
      reason: 'operation_denied',
      operationId: id,
      operationClass: operationClass(id),
      ...(denied?.requires ? { requires: denied.requires } : {}),
      message: `${id} is not available to ${plainTerminal(denied, control) ? 'OpenCove terminals' : 'agent terminals'}: ${sessionGrantAccess(id, grant, control).reason}. Nothing was changed.`,
    },
  })
}

/**
 * Why an admitted grant still gets no web session ticket while Browser Access has a password: the
 * ticket would open a Web session without it. The app's own bearer is refused there too.
 */
export function webSessionTicketPasswordError(id: string) {
  return createAppErrorDescriptor('common.forbidden', {
    details: {
      reason: 'operation_denied',
      operationId: id,
      operationClass: operationClass(id),
      requires: 'person',
      message: `${id} is not available while Browser Access has a password: a ticket would open a Web session without it. A person signs in with the password. Nothing was changed.`,
    },
  })
}
