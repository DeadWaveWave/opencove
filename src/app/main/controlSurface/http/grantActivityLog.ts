import { appendFile, readFile, rename, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  GrantActivityEntry,
  ListActivityInput,
} from '../../../../shared/contracts/dto/grantActivity'
import { operationClass as classOf } from './operationClasses'
import type { GrantControl } from './sessionGrantControlLevel'
import type { SessionGrant } from './sessionGrantRegistry'

export const GRANT_ACTIVITY_FILE = 'grant-activity.jsonl'
const DEFAULT_MAX_BYTES = 1024 * 1024
const DEFAULT_LIST_LIMIT = 50
const TARGET_KEYS = [
  'nodeId',
  'spaceId',
  'projectId',
  'workspaceId',
  'sessionId',
  'taskId',
  'pluginId',
  'mountId',
  'endpointId',
  'viewId',
  'parentSpaceId',
] as const
const MAX_TARGET_VALUE = 128

/**
 * Ids a request names, for the activity record. Only these known id fields are kept, as short
 * strings: never prompt text, file contents, environment values or other free text.
 */
export function summarizeGrantTarget(payload: unknown): Record<string, string> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {}
  }
  const record = payload as Record<string, unknown>
  const target: Record<string, string> = {}
  for (const key of TARGET_KEYS) {
    const value = record[key]
    if (typeof value === 'string' && value.length > 0) {
      target[key] = value.slice(0, MAX_TARGET_VALUE)
    }
  }
  return target
}

/**
 * Append-only record of what session-grant callers did on this Worker: every allowed mutation and
 * every refusal. It is a visibility aid for the person, not a tamper-proof audit log: any process
 * running as the same OS user can edit or delete the file. It holds one JSON object per line under
 * the Worker's user data directory, is capped at `maxBytes` and rotates once (`.1`), so at most
 * twice the cap is kept. Writes are serialized and never fail the request they describe.
 */
export class GrantActivityLog {
  readonly #path: string

  readonly #maxBytes: number

  #size: number | null = null

  #pending: Promise<void> = Promise.resolve()

  public constructor(userDataPath: string, options: { maxBytes?: number } = {}) {
    this.#path = join(userDataPath, GRANT_ACTIVITY_FILE)
    this.#maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  }

  public record(entry: GrantActivityEntry): Promise<void> {
    const line = `${JSON.stringify(entry)}\n`
    this.#pending = this.#pending
      .then(() => this.#append(line))
      .catch(() => {
        // Re-read the size next time: the file may have been moved or removed underneath us.
        this.#size = null
      })
    return this.#pending
  }

  async #append(line: string): Promise<void> {
    const bytes = Buffer.byteLength(line)
    if (this.#size === null) {
      this.#size = await stat(this.#path).then(
        info => info.size,
        () => 0,
      )
    }
    if (this.#size > 0 && this.#size + bytes > this.#maxBytes) {
      await rename(this.#path, `${this.#path}.1`)
      this.#size = 0
    }
    await appendFile(this.#path, line, { encoding: 'utf8', mode: 0o600 })
    this.#size += bytes
  }

  /** Newest first; unreadable lines are skipped. */
  public async list(filter: ListActivityInput = {}): Promise<GrantActivityEntry[]> {
    await this.#pending
    const read = (path: string) => readFile(path, 'utf8').catch(() => '')
    const text = `${await read(`${this.#path}.1`)}${await read(this.#path)}`
    const limit = filter.limit ?? DEFAULT_LIST_LIMIT
    const entries: GrantActivityEntry[] = []
    const lines = text.split('\n')
    for (let index = lines.length - 1; index >= 0 && entries.length < limit; index--) {
      const entry = parseEntry(lines[index])
      if (
        entry &&
        (filter.nodeId === undefined || entry.nodeId === filter.nodeId) &&
        (filter.operationId === undefined || entry.operationId === filter.operationId) &&
        (filter.decision === undefined || entry.decision === filter.decision)
      ) {
        entries.push(entry)
      }
    }
    return entries
  }
}

function parseEntry(line: string): GrantActivityEntry | null {
  if (!line.trim()) {
    return null
  }
  try {
    const value = JSON.parse(line) as GrantActivityEntry
    return value && typeof value === 'object' && typeof value.operationId === 'string'
      ? value
      : null
  } catch {
    return null
  }
}

const RECORDED_ALLOWED_CLASSES: ReadonlySet<string> = new Set([
  'canvas',
  'runtime',
  'coordinate',
  'configure',
])

/**
 * The activity entry for one grant call, from its admission envelope: every refusal, and every
 * admitted mutation with its outcome. Admitted reads are not recorded.
 */
export function grantActivityEntry(input: {
  auth: { grant: Pick<SessionGrant, 'nodeId' | 'sessionId' | 'projectId'>; control?: GrantControl }
  operationId: string
  payload: unknown
  result: { ok: boolean; error?: { code?: string; details?: unknown } }
  now: Date
}): GrantActivityEntry | null {
  const { auth, operationId, result } = input
  const operationClass = classOf(operationId)
  const denied = !result.ok && result.error?.code === 'common.forbidden'
  if (!denied && !RECORDED_ALLOWED_CLASSES.has(operationClass)) {
    return null
  }
  const details = result.error?.details
  const reason =
    details &&
    typeof details === 'object' &&
    'reason' in details &&
    typeof details.reason === 'string'
      ? details.reason
      : 'forbidden'
  return {
    at: input.now.toISOString(),
    operationId,
    class: operationClass,
    decision: denied ? 'denied' : 'allowed',
    ...(denied ? { reason } : { outcome: result.ok ? ('ok' as const) : ('failed' as const) }),
    ...(auth.control ? { level: auth.control.level } : {}),
    nodeId: auth.grant.nodeId,
    sessionId: auth.grant.sessionId,
    projectId: auth.grant.projectId || null,
    target: summarizeGrantTarget(input.payload),
  }
}
