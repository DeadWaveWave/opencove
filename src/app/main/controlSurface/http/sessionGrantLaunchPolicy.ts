import { assertSessionGrantLaunchPrompt } from '../../../../shared/utils/grantInitialPromptPolicy'
import { createAppError } from '../../../../shared/errors/appError'
import {
  AGENT_CONTROL_LEVEL_PLACE,
  AGENT_PERMISSIONS_PLACE,
  AGENT_WORKER_ACCESS_PLACE,
} from '../../../../shared/errors/grantTargetRefusal'
import type { GrantCheckDeps } from './sessionGrantPolicy'

const commonFields = ['prompt', 'provider', 'model', 'agentFullAccess', 'cols', 'rows']
const localFields = new Set([...commonFields, 'spaceId', 'cwd'])
const mountedFields = new Set([...commonFields, 'mountId', 'cwdUri'])
export const SESSION_GRANT_FULL_ACCESS_PATH =
  'Settings → Agent → Providers → Permissions → Full Access Mode'
/** The GUI place of the agent control level, named in Operator-level refusals. */
export const SESSION_GRANT_CONTROL_LEVEL_PATH = AGENT_CONTROL_LEVEL_PLACE
/** The GUI place of the Worker setting, named when the Worker's own runtime is refused. */
export const SESSION_GRANT_WORKER_ACCESS_PATH = AGENT_WORKER_ACCESS_PLACE
/** The GUI place that holds both the level and the Worker setting. */
export const SESSION_GRANT_PERMISSIONS_PATH = AGENT_PERMISSIONS_PLACE
export const SESSION_GRANT_LAUNCH_REJECTED_FIELDS: Readonly<Record<string, string>> = {
  env: 'the user’s configured agent environment always applies',
  executablePathOverride: 'the user’s configured agent executable always applies',
  resumeSessionId: 'agent terminals can only start new conversations',
  codexReuseRunningAppServer: 'agent terminals cannot change the agent connection policy',
  mode: 'agent terminals can only start new conversations; omit mode',
}

export function checkSessionGrantLaunch(payload: unknown, deps: GrantCheckDeps): void {
  const allowedFields = deps.operationId === 'session.launchAgent' ? localFields : mountedFields
  // Validation normalizes omitted overrides to null and mode to new. Inspect the wire keys
  // after validation, so explicit false/null/new cannot masquerade as an omitted field.
  if (!deps.wirePayload || typeof deps.wirePayload !== 'object') {
    throw createAppError('common.forbidden', {
      details: {
        reason: 'field_denied',
        operationId: deps.operationId,
        message: 'Agent launch input is unavailable. Nothing was changed.',
      },
    })
  }
  for (const field of Object.keys(deps.wirePayload)) {
    if (allowedFields.has(field)) {
      continue
    }
    const reasons = SESSION_GRANT_LAUNCH_REJECTED_FIELDS
    const message = `${deps.operationId}.${field} is not available to agent terminals: ${Object.hasOwn(reasons, field) ? reasons[field] : 'this launch field is not approved for agent terminals'}. Nothing was changed.`
    throw createAppError('common.forbidden', {
      details: { reason: 'field_denied', operationId: deps.operationId, field, message },
    })
  }
  const prompt =
    payload &&
    typeof payload === 'object' &&
    'prompt' in payload &&
    typeof payload.prompt === 'string'
      ? payload.prompt.trim()
      : ''
  assertSessionGrantLaunchPrompt(prompt, deps.operationId)
}
