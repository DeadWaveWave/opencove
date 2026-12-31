import { createAppError } from './appError'

/** The GUI place of the agent control level, named in refusals an Operator-level agent would pass. */
export const AGENT_PERMISSIONS_PLACE = 'Settings → Agent → Permissions'
export const AGENT_CONTROL_LEVEL_PLACE = `${AGENT_PERMISSIONS_PLACE} → Agent control`
/** Where a person lets Operator agents manage the Worker itself, next to the level. */
export const AGENT_WORKER_ACCESS_PLACE = `${AGENT_PERMISSIONS_PLACE} → Agents manage the Worker`

/**
 * Why a session-grant caller may call an operation but not on this target. The closed set of
 * `details.reason` values every target refusal carries (policy-table refusals use
 * `operation_denied` instead).
 */
export const GRANT_TARGET_REFUSAL_REASONS = [
  'not_created_by_caller',
  'project_mismatch',
  'agent_identity_mismatch',
  'not_current_holder',
] as const
export type GrantTargetRefusalReason = (typeof GRANT_TARGET_REFUSAL_REASONS)[number]

const operatorLevel = `It needs the Operator agent control level, which a person can turn on in ${AGENT_CONTROL_LEVEL_PLACE}`

/**
 * Every refusal a handler makes about WHOSE target it is. One sentence family, as the policy
 * refusals: what was refused, why (whose it is), who can do it or allow it, "Nothing was changed.".
 * A hint states a fact; it never offers a different action as if it were equivalent.
 */
export const GRANT_TARGET_REFUSALS = {
  end_session: {
    reason: 'not_created_by_caller',
    message: (operationId: string) =>
      `${operationId} would end a session that neither you nor an agent you started began; at the Collaborator level an agent ends only those. ${operatorLevel}; a person can also stop it in OpenCove. Nothing was changed.`,
  },
  restart_agent: {
    reason: 'not_created_by_caller',
    message: (operationId: string) =>
      `${operationId} would restart an agent that neither you nor an agent you started began; at the Collaborator level an agent restarts only those. ${operatorLevel}; a person can also click Reload session in the agent's header. Nothing was changed.`,
  },
  end_session_not_started: {
    reason: 'not_created_by_caller',
    message: (operationId: string) =>
      `${operationId} would end a session this terminal did not start; a terminal that another session started ends only what it started. A person can stop it in OpenCove. Nothing was changed.`,
  },
  restart_agent_not_started: {
    reason: 'not_created_by_caller',
    message: (operationId: string) =>
      `${operationId} would restart an agent this terminal did not start; a terminal that another session started restarts only what it started. A person can click Reload session in the agent's header. Nothing was changed.`,
  },
  type_terminal: {
    reason: 'not_created_by_caller',
    message: (operationId: string) =>
      `${operationId} would type into a terminal that neither you nor an agent you started began; at the Collaborator level an agent types only into those. ${operatorLevel}; a person can also type into it in OpenCove. Nothing was changed.`,
    hint: 'Terminals you start accept your input.',
  },
  type_terminal_not_started: {
    reason: 'not_created_by_caller',
    message: (operationId: string) =>
      `${operationId} would type into a terminal this terminal did not start; a terminal types only into terminals it started. A person can type into it in OpenCove. Nothing was changed.`,
    hint: 'Terminals you start accept your input.',
  },
  other_project: {
    reason: 'project_mismatch',
    message: (operationId: string) =>
      `${operationId} targets another project; at the Collaborator level an agent changes only its own project. ${operatorLevel}. Nothing was changed.`,
  },
  other_project_not_agent: {
    reason: 'project_mismatch',
    message: (operationId: string) =>
      `${operationId} targets another project; a terminal changes only its own project. A person can do this in OpenCove, or run the command from a terminal in that project. Nothing was changed.`,
  },
  claim_for_other_agent: {
    reason: 'agent_identity_mismatch',
    message: (operationId: string) =>
      `${operationId} would claim a task for an agent that is neither you nor an agent you started; at the Collaborator level an agent claims tasks only for those. ${operatorLevel}; that agent can also claim it itself, and a person can assign the task in OpenCove. Nothing was changed.`,
  },
  claim_for_other_agent_not_started: {
    reason: 'agent_identity_mismatch',
    message: (operationId: string) =>
      `${operationId} would claim a task for an agent this terminal did not start; a terminal claims tasks only for agents it started. That agent can also claim it itself, and a person can assign the task in OpenCove. Nothing was changed.`,
  },
  release_other_holder: {
    reason: 'not_current_holder',
    message: (operationId: string) =>
      `${operationId} would release a task held by an agent that is neither you nor an agent you started; at the Collaborator level an agent releases only those. ${operatorLevel}; the holder can also release it itself, and a person can release it in OpenCove. Nothing was changed.`,
  },
  release_other_holder_not_started: {
    reason: 'not_current_holder',
    message: (operationId: string) =>
      `${operationId} would release a task held by an agent this terminal did not start; a terminal releases only tasks of agents it started. The holder can also release it itself, and a person can release it in OpenCove. Nothing was changed.`,
  },
  finish_other_holder: {
    reason: 'not_current_holder',
    message: (operationId: string) =>
      `${operationId} would take a task out of "doing" while it is held by an agent that is neither you nor an agent you started; at the Collaborator level an agent does that only for those. Releasing the task in their place needs the Operator agent control level, which a person can turn on in ${AGENT_CONTROL_LEVEL_PLACE}; the holder can also change the status itself, and a person can change it in OpenCove. Nothing was changed.`,
  },
  finish_other_holder_not_started: {
    reason: 'not_current_holder',
    message: (operationId: string) =>
      `${operationId} would take a task out of "doing" while it is held by an agent this terminal did not start; a terminal does that only for agents it started. The holder can also change the status itself, and a person can change it in OpenCove. Nothing was changed.`,
  },
} as const satisfies Record<
  string,
  { reason: GrantTargetRefusalReason; message: (operationId: string) => string; hint?: string }
>
export type GrantTargetRefusalKind = keyof typeof GRANT_TARGET_REFUSALS

/**
 * The one place that words a project refusal for its caller: the Operator level is offered only to
 * a caller positively known to host an agent (only those could use it). In doubt (absent, or the
 * fact could not be read) the refusal says what a person can do instead.
 */
export function otherProjectRefusalKind(
  hostsAgent: boolean | undefined,
): 'other_project' | 'other_project_not_agent' {
  return hostsAgent === true ? 'other_project' : 'other_project_not_agent'
}

const TASK_HOLDER_REFUSALS = {
  claim: 'claim_for_other_agent',
  release: 'release_other_holder',
  finish: 'finish_other_holder',
} as const

/**
 * A task claimed, released or taken out of "doing" for an agent outside the caller's tree, worded
 * for its caller as `otherProjectRefusalKind` does: only a caller known to host an agent hears about
 * Operator.
 */
export function taskHolderRefusalKind(
  operation: keyof typeof TASK_HOLDER_REFUSALS,
  hostsAgent: boolean | undefined,
): GrantTargetRefusalKind {
  const kind = TASK_HOLDER_REFUSALS[operation]
  return hostsAgent === true ? kind : `${kind}_not_started`
}

/**
 * How a caller bound by the creation-tree rule is told it may not end a session. An agent's caller
 * hears about the Operator level; a caller that hosts no agent never could use it, so it is not
 * offered.
 */
export type EndSessionRefusalKind = 'end_session' | 'end_session_not_started'

/** Below the Operator level: which sessions a caller may end, and how a refusal is worded. */
export interface EndSessionRule {
  readonly allows: (nodeId: string) => Promise<boolean>
  readonly refusal: EndSessionRefusalKind
}

export function isGrantTargetRefusalReason(value: unknown): value is GrantTargetRefusalReason {
  return (GRANT_TARGET_REFUSAL_REASONS as readonly unknown[]).includes(value)
}

/** The details a target refusal carries; `message` is the full sentence clients show as written. */
export function grantTargetRefusalDetails(
  kind: GrantTargetRefusalKind,
  operationId: string,
  extra: Record<string, unknown> = {},
  /** One more sentence of fact, placed before the closing "Nothing was changed.". */
  fact?: string,
) {
  const refusal = GRANT_TARGET_REFUSALS[kind]
  const message = refusal.message(operationId)
  return {
    ...extra,
    reason: refusal.reason,
    operationId,
    message: fact
      ? message.replace(/ Nothing was changed\.$/, ` ${fact} Nothing was changed.`)
      : message,
    ...('hint' in refusal ? { hint: refusal.hint } : {}),
    // Whose target it is does not change by trying again.
    retryable: false,
  }
}

export function grantTargetRefusal(
  kind: GrantTargetRefusalKind,
  operationId: string,
  extra: Record<string, unknown> = {},
  fact?: string,
) {
  const details = grantTargetRefusalDetails(kind, operationId, extra, fact)
  return createAppError('common.forbidden', { debugMessage: details.message, details })
}
