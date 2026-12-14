import { taskMutationAccessErrorPresentation } from '../../../shared/errors/taskMutationAccessError'
import { agentSpawnErrorPresentation } from '../../../shared/errors/agentSpawnError'
import { CliError } from './errors'
import { nodeParentErrorPresentation } from '../../../shared/errors/nodeParentError'
import { initialPromptErrorPresentation } from '../../../shared/errors/initialPromptFeedback'
import { isCanvasUnreachable } from '../../../shared/errors/canvasReachError'
import type { AppErrorParams } from '../../../shared/contracts/dto'
import { isGrantTargetRefusalReason } from '../../../shared/errors/grantTargetRefusal'

/** HTTP authentication/authorization status takes precedence over legacy descriptors. */
export function authorizationError(
  status: number | undefined,
  error?: { code?: string; details?: unknown; params?: AppErrorParams },
): CliError | undefined {
  if (status === 401 || (status !== 403 && error?.code === 'control_surface.unauthorized')) {
    return new CliError(
      error?.code ?? 'context.unauthorized',
      4,
      'The control token is invalid or has been revoked.',
      'Check the endpoint and restart the terminal if its session has ended.',
    )
  }
  if (status === 403 || error?.code === 'common.forbidden') {
    const task = error && taskMutationAccessErrorPresentation(error)
    const initialPrompt = error && initialPromptErrorPresentation(error)
    const spawn = error && agentSpawnErrorPresentation(error)
    const parent =
      error?.code === 'common.forbidden' ? nodeParentErrorPresentation(error) : undefined
    const details = error?.details
    const policy =
      details && typeof details === 'object' ? (details as Record<string, unknown>) : undefined
    // Policy refusals and target refusals (whose node, which project) carry their full sentence.
    const policyReason =
      policy?.reason === 'operation_denied' ||
      policy?.reason === 'field_denied' ||
      isGrantTargetRefusalReason(policy?.reason)
    if (isCanvasUnreachable(details) && typeof policy?.message === 'string') {
      return new CliError(
        error?.code ?? 'common.forbidden',
        4,
        policy.message,
        typeof policy.hint === 'string' ? policy.hint : undefined,
        details,
      )
    }
    return new CliError(
      error?.code ?? 'common.forbidden',
      4,
      task?.message ??
        initialPrompt?.message ??
        spawn?.message ??
        parent?.message ??
        (policyReason && typeof policy?.message === 'string'
          ? policy.message
          : 'This credential does not permit the operation.'),
      task?.hint ??
        initialPrompt?.hint ??
        spawn?.hint ??
        parent?.hint ??
        (policyReason && typeof policy?.hint === 'string' ? policy.hint : undefined),
      details,
    )
  }
  return undefined
}
