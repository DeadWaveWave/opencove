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
const MAX_TARGET_ITEMS = 50
/** Short, non-secret fields: a setting key (never its value) and a plugin source. */
const SOURCE_KEYS = ['key', 'directory', 'repository'] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function shortStrings(values: unknown[]): string[] {
  return values
    .filter((value): value is string => typeof value === 'string' && value.length > 0)
    .slice(0, MAX_TARGET_ITEMS)
    .map(value => value.slice(0, MAX_TARGET_VALUE))
}

function setList(target: Record<string, string | string[]>, key: string, values: unknown[]) {
  const list = shortStrings(values)
  if (list.length > 0) {
    target[key] = list
  }
}

/** Node titles keyed by id, read before the call (a deleted node keeps its name here). */
export type GrantActivityTitles = ReadonlyMap<string, string>

/** Names of what a successful write touched: a project or Space `name`, node titles. */
function resultNames(value: unknown): Record<string, string | string[]> {
  if (!isRecord(value)) {
    return {}
  }
  const names: Record<string, string | string[]> = {}
  if (typeof value.name === 'string' && value.name.length > 0) {
    names.name = value.name.slice(0, MAX_TARGET_VALUE)
  }
  // A single created or changed node (node create, convert, update of one node).
  if (isRecord(value.node) && typeof value.node.title === 'string' && value.node.title) {
    names.title = value.node.title.slice(0, MAX_TARGET_VALUE)
  }
  const nodes = [
    ...(Array.isArray(value.nodes) ? value.nodes : []),
    ...(Array.isArray(value.results) ? value.results.map(item => isRecord(item) && item.node) : []),
  ]
  setList(
    names,
    'names',
    nodes.map(node => (isRecord(node) ? node.title : null)),
  )
  return names
}

/**
 * What a request named, for the activity record: known id fields as short strings, bulk `nodeIds`
 * (capped), a setting key (never its value), a plugin source, and, from a successful result, the
 * names of what it touched. Never prompt text, file contents, environment values or settings values.
 */
export function summarizeGrantTarget(
  payload: unknown,
  value?: unknown,
  titles?: GrantActivityTitles,
): Record<string, string | string[]> {
  if (!isRecord(payload)) {
    return {}
  }
  const record = payload
  const target: Record<string, string | string[]> = {}
  for (const key of [...TARGET_KEYS, ...SOURCE_KEYS]) {
    const item = record[key]
    if (typeof item === 'string' && item.length > 0) {
      target[key] = item.slice(0, MAX_TARGET_VALUE)
    }
  }
  if (Array.isArray(record.nodeIds)) {
    setList(target, 'nodeIds', record.nodeIds)
  }
  if (Array.isArray(record.changes)) {
    setList(
      target,
      'keys',
      record.changes.map(change => (isRecord(change) ? change.key : null)),
    )
  }
  // Titles only, as they were when the call was made: never note text, prompts or output.
  const before: Record<string, string | string[]> = {}
  const title = typeof target.nodeId === 'string' ? titles?.get(target.nodeId) : undefined
  if (title) {
    before.title = title.slice(0, MAX_TARGET_VALUE)
  }
  if (Array.isArray(target.nodeIds) && titles) {
    setList(
      before,
      'names',
      target.nodeIds.map(id => titles.get(id)),
    )
  }
  return { ...target, ...before, ...resultNames(value) }
}

/** The node ids a request names (`nodeId`, bulk `nodeIds`), capped like the record. */
export function namedNodeIds(payload: unknown): string[] {
  if (!isRecord(payload)) {
    return []
  }
  return shortStrings([payload.nodeId, ...(Array.isArray(payload.nodeIds) ? payload.nodeIds : [])])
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

  readonly #nodeTitles: ((nodeIds: readonly string[]) => Promise<GrantActivityTitles>) | undefined

  public constructor(
    userDataPath: string,
    options: {
      maxBytes?: number
      /** Current titles of these nodes; read before a recorded call so a deletion keeps names. */
      nodeTitles?: (nodeIds: readonly string[]) => Promise<GrantActivityTitles>
    } = {},
  ) {
    this.#path = join(userDataPath, GRANT_ACTIVITY_FILE)
    this.#maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
    this.#nodeTitles = options.nodeTitles
  }

  /** Titles of the nodes a grant call names, for calls that are recorded; never throws. */
  public async titlesBefore(
    operationId: string,
    payload: unknown,
  ): Promise<GrantActivityTitles | undefined> {
    const ids = namedNodeIds(payload)
    if (
      !this.#nodeTitles ||
      ids.length === 0 ||
      !RECORDED_ALLOWED_CLASSES.has(classOf(operationId))
    ) {
      return undefined
    }
    return await this.#nodeTitles(ids).catch(() => undefined)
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
    const since = filter.since === undefined ? undefined : Date.parse(filter.since)
    const entries: GrantActivityEntry[] = []
    const lines = text.split('\n')
    for (let index = lines.length - 1; index >= 0 && entries.length < limit; index--) {
      const entry = parseEntry(lines[index])
      if (
        entry &&
        (filter.nodeId === undefined || entry.nodeId === filter.nodeId) &&
        (filter.operationId === undefined || entry.operationId === filter.operationId) &&
        (filter.decision === undefined || entry.decision === filter.decision) &&
        (filter.projectId === undefined || entry.projectId === filter.projectId) &&
        (since === undefined || Date.parse(entry.at) >= since)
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

/** A preview is any request whose input carries the shared `dryRun: true` flag. */
function isDryRun(payload: unknown): boolean {
  return (
    typeof payload === 'object' &&
    payload !== null &&
    !Array.isArray(payload) &&
    (payload as Record<string, unknown>).dryRun === true
  )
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
  result: { ok: boolean; value?: unknown; error?: { code?: string; details?: unknown } }
  now: Date
  titles?: GrantActivityTitles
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
    ...(isDryRun(input.payload) ? { dryRun: true as const } : {}),
    nodeId: auth.grant.nodeId,
    sessionId: auth.grant.sessionId,
    projectId: auth.grant.projectId || null,
    target: summarizeGrantTarget(input.payload, result.ok ? result.value : undefined, input.titles),
  }
}
