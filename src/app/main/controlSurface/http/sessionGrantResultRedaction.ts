import { isRetiredAgentProviderId } from '../../../../shared/contracts/recordedAgentProvider'

/**
 * Agent credentials may only start new conversations (the launch policy refuses
 * `resumeSessionId`), so they never read a provider's resume id either. In every result a grant
 * receives:
 * - a `resumeSessionId` field, at any depth, becomes `resumable: boolean`, and the id is masked in
 *   every other string of the same record (a resumed agent's `command` and `args` name it);
 * - every recorded task agent session (`agentSessions[]`, wherever a result carries one) says only
 *   whether it can be resumed, in place of its `sessionId`;
 * - the rows of `agent.listSessions` (the provider's own conversations) say only `resumable`.
 * People and desktop clients keep the ids, and so does the Worker itself: an operation that another
 * operation invokes for a grant ("node create agent" launching the session whose resume id it
 * saves) reads the real result. Only the response that leaves to the grant is rewritten
 * (`responseForCaller`, applied by the transport).
 */
export function responseForCaller<Result extends { ok: boolean; value?: unknown }>(
  auth: { kind: string } | undefined,
  operationId: string,
  result: Result,
): Result {
  return auth?.kind === 'session-grant' && result.ok
    ? { ...result, value: redactGrantResult(result.value, operationId) }
    : result
}

export function redactGrantResult(value: unknown, operationId?: string): unknown {
  // Introspection describes operations (a field named resumeSessionId and why it is refused),
  // never a session.
  if (operationId?.startsWith('system.')) {
    return value
  }
  if (operationId === 'agent.listSessions' && isRecord(value) && Array.isArray(value.sessions)) {
    return redactGrantResult({ ...value, sessions: value.sessions.map(withoutResumeId) })
  }
  return needsRedaction(value) ? redact(value) : value
}

const MASK = '[redacted]'

/** A resume id field holds an id or nothing; anything else (a schema, a reason) is not one. */
function isResumeIdValue(value: unknown): boolean {
  return value === null || value === undefined || typeof value === 'string'
}

/** The bytes of a file are one value, not a record with one field per byte. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) && !ArrayBuffer.isView(value)
}

/** Only results that (somewhere below) hold a resume id are copied. */
function needsRedaction(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(needsRedaction)
  }
  if (!isRecord(value)) {
    return false
  }
  return Object.entries(value).some(
    ([key, entry]) =>
      (key === 'resumeSessionId' && isResumeIdValue(entry)) ||
      (key === 'agentSessions' && Array.isArray(entry)) ||
      needsRedaction(entry),
  )
}

function redact(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(redact)
  }
  if (!isRecord(value)) {
    return value
  }
  const resumeId = value.resumeSessionId
  const record =
    Object.hasOwn(value, 'resumeSessionId') && isResumeIdValue(resumeId)
      ? masked(withoutKey(value, 'resumeSessionId', resumeId), resumeId)
      : value
  return Object.fromEntries(
    Object.entries(record).map(([key, entry]) =>
      key === 'agentSessions' && Array.isArray(entry)
        ? [key, entry.map(withoutResumeId).map(redact)]
        : [key, redact(entry)],
    ),
  )
}

function withoutKey(record: Record<string, unknown>, key: string, id: unknown) {
  const { [key]: _removed, ...rest } = record
  return Object.hasOwn(rest, 'resumable') ? rest : { ...rest, resumable: isResumable(record, id) }
}

/** An agent OpenCove no longer has cannot go on, whatever id its session left. */
function isResumable(record: Record<string, unknown>, id: unknown): boolean {
  return typeof id === 'string' && id.length > 0 && !isRetiredAgentProviderId(record.provider)
}

/** The id masked wherever else the record repeats it (strings at any depth). */
function masked<T>(value: T, id: unknown): T {
  if (typeof id !== 'string' || id.length === 0) {
    return value
  }
  if (typeof value === 'string') {
    return value.replaceAll(id, MASK) as T
  }
  if (Array.isArray(value)) {
    return value.map(entry => masked(entry, id)) as T
  }
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, masked(entry, id)]),
    ) as T
  }
  return value
}

function withoutResumeId(record: unknown): unknown {
  if (!isRecord(record)) {
    return record
  }
  const { sessionId, ...rest } = record
  return Object.hasOwn(record, 'sessionId')
    ? { ...rest, resumable: isResumable(record, sessionId) }
    : record
}
