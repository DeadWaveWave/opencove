import type {
  AgentLaunchMode,
  AgentProviderId,
  LaunchAgentSessionInMountInput,
  LaunchAgentSessionInput,
} from '../../../../shared/contracts/dto'
import { AGENT_PROVIDER_IDS } from '../../../../shared/contracts/dto/agent'
import { createAppError } from '../../../../shared/errors/appError'
import type { RequestAuth } from '../http/requestAuth'

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function normalizeOptionalString(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null
  }

  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

export function normalizeOptionalPositiveInt(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null
  }

  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null
  }

  const normalized = Math.floor(value)
  return normalized > 0 ? normalized : null
}

export function normalizeAgentProviderId(
  value: unknown,
  operationId: string,
): AgentProviderId | null {
  const provider = normalizeOptionalString(value)
  if (!provider) {
    return null
  }

  if (AGENT_PROVIDER_IDS.includes(provider as AgentProviderId)) {
    return provider as AgentProviderId
  }

  throw createAppError('common.invalid_input', {
    debugMessage: `Invalid payload for ${operationId}: ${provider}`,
  })
}

export function normalizeFileSystemUri(uri: unknown, operationId: string): string {
  if (typeof uri !== 'string') {
    throw createAppError('common.invalid_input', {
      debugMessage: `Invalid payload for ${operationId} uri.`,
    })
  }

  const normalized = uri.trim()
  if (normalized.length === 0) {
    throw createAppError('common.invalid_input', {
      debugMessage: `Missing payload for ${operationId} uri.`,
    })
  }

  let parsed: URL
  try {
    parsed = new URL(normalized)
  } catch {
    throw createAppError('common.invalid_input', {
      debugMessage: `Invalid payload for ${operationId} uri.`,
    })
  }

  if (parsed.protocol !== 'file:') {
    throw createAppError('common.invalid_input', {
      debugMessage: `Unsupported uri scheme for ${operationId}: ${parsed.protocol}`,
    })
  }

  return normalized
}

/** Preserve the launch allowlist when forwarding a mounted request to its executing Worker. */
export function toLocalAgentLaunchInput(
  payload: LaunchAgentSessionInMountInput,
  cwd: string,
  mode: AgentLaunchMode,
): LaunchAgentSessionInput {
  return {
    cwd,
    prompt: payload.prompt,
    provider: payload.provider ?? null,
    mode,
    model: payload.model ?? null,
    resumeSessionId: payload.resumeSessionId ?? null,
    env: payload.env ?? null,
    executablePathOverride: payload.executablePathOverride ?? null,
    agentFullAccess: payload.agentFullAccess ?? null,
    codexReuseRunningAppServer: payload.codexReuseRunningAppServer ?? null,
    cols: payload.cols,
    rows: payload.rows,
  }
}

/** Forward admitted grant input without turning normalized defaults into explicit overrides. */
export function toMountedAgentLaunchInput(
  payload: LaunchAgentSessionInput,
  target: { mountId: string; cwdUri: string | null },
  auth: RequestAuth | undefined,
): LaunchAgentSessionInMountInput {
  const base = {
    ...target,
    prompt: payload.prompt,
    provider: payload.provider ?? null,
    model: payload.model ?? null,
    cols: payload.cols,
    rows: payload.rows,
  }
  return auth?.kind === 'session-grant'
    ? {
        ...base,
        ...(typeof payload.agentFullAccess === 'boolean'
          ? { agentFullAccess: payload.agentFullAccess }
          : {}),
      }
    : {
        ...base,
        ...(payload.intent ? { intent: payload.intent } : {}),
        mode: payload.mode === 'resume' ? 'resume' : 'new',
        resumeSessionId: normalizeOptionalString(payload.resumeSessionId),
        env: payload.env ?? null,
        executablePathOverride: payload.executablePathOverride ?? null,
        agentFullAccess: payload.agentFullAccess ?? null,
        codexReuseRunningAppServer: payload.codexReuseRunningAppServer ?? null,
      }
}
