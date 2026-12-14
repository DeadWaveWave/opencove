import type { TaskAgentSessionDto } from '../../../../shared/contracts/dto'

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

/**
 * The agent sessions a task recorded, as `node get` shows them. The recorded prompt is left out on
 * purpose: a closed session's prompt is not readable anywhere else through the Control Surface.
 */
export function toTaskAgentSessions(value: unknown): TaskAgentSessionDto[] {
  if (!Array.isArray(value)) {
    return []
  }
  return value.flatMap(record => {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      return []
    }
    const r = record as Record<string, unknown>
    const id = text(r.id)
    const provider = text(r.provider)
    const startedAt = text(r.createdAt)
    if (!id || !provider || !startedAt) {
      return []
    }
    return [
      {
        id,
        provider,
        sessionId: text(r.resumeSessionId),
        model: text(r.effectiveModel) ?? text(r.model),
        directory: text(r.lastDirectory) ?? text(r.boundDirectory) ?? '',
        startedAt,
        lastRunAt: text(r.lastRunAt) ?? startedAt,
        endedAt: text(r.endedAt),
        exitCode: typeof r.exitCode === 'number' && Number.isFinite(r.exitCode) ? r.exitCode : null,
        status: text(r.status),
      },
    ]
  })
}
