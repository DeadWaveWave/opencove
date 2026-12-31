import { appendFile, readFile, rename, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  GrantActivityChange,
  GrantActivityEntry,
  ListActivityInput,
} from '../../../../shared/contracts/dto/grantActivity'
import { readUnknownOutcome } from '../../../../shared/errors/unknownOutcome'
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
  'taskNodeId',
  'agentNodeId',
  'candidateId',
] as const
const MAX_TARGET_VALUE = 128
const MAX_TARGET_ITEMS = 50
/**
 * Short, non-secret fields: a setting key (never its value), a plugin source, the file or worktree
 * a runtime write touched (its path, never its contents) and a branch name.
 */
const SOURCE_KEYS = [
  'key',
  'directory',
  'repository',
  'uri',
  'sourceUri',
  'targetUri',
  'worktreePath',
  'repoPath',
  'nextName',
] as const

/** The source fields that hold a name, not a place: a setting key and a branch name. */
const NAME_KEYS: ReadonlySet<string> = new Set(['key', 'nextName'])

/** @internal Every payload field a recorded write can name its target by (the audit test reads this). */
export const activityTargetFieldsForTests: ReadonlySet<string> = new Set([
  ...TARGET_KEYS,
  ...SOURCE_KEYS,
  'nodeIds',
  'changes',
])

/**
 * @internal The operations whose target sits one level down in `payload.target` (and its
 * `locator`). Reading it is a decision per operation, so a new one is not recorded by accident.
 */
export const nestedTargetOperationsForTests: ReadonlySet<string> = new Set(['canvas.focus'])

/**
 * What a URL parser drops before it reads a value: tabs and line breaks anywhere, and controls,
 * spaces and invisible format characters at the start. The record matches on the same text.
 */
const UNREAD_ANYWHERE = /[\t\n\r]/g
// eslint-disable-next-line no-control-regex -- the characters a URL parser skips at the start
const UNREAD_LEAD = /^[\u0000-\u0020\u007f-\u009f\u200b-\u200f\u2028-\u202f\u2060-\u2069\ufeff]+/u

/**
 * Text that is not a URL the parser accepts, without what could hold a credential: everything up
 * to the last "@" of `within` (all of the text, or its first segment), and a query or fragment.
 */
function withoutCredentialSlots(
  prefix: string,
  rest: string,
  within: 'all' | 'firstSegment',
): string {
  const tail = rest.search(/[?#]/)
  // An "@" after a "?" or "#" may close a password that holds one: which part names the host
  // is unknown, so none of it is kept.
  if (tail !== -1 && rest.includes('@', tail)) {
    return `${prefix}…`
  }
  const bare = tail === -1 ? rest : rest.slice(0, tail)
  const end = within === 'all' ? -1 : bare.search(/[\\/]/)
  const scope = end === -1 ? bare : bare.slice(0, end)
  const at = scope.lastIndexOf('@')
  return prefix + (at > 0 ? bare.slice(at + 1) : bare)
}

/**
 * A source value as the record keeps it: a URL without userinfo, query or fragment (they can hold
 * credentials), a `data:`/`blob:` URI by its scheme only (the rest is content), a path as typed.
 */
function sourceValue(raw: string): string {
  const value = raw.replace(UNREAD_ANYWHERE, '').replace(UNREAD_LEAD, '').trimEnd()
  const inline = /^(data|blob):/i.exec(value)
  if (inline) {
    return `${inline[1].toLowerCase()}:…`
  }
  // A drive letter is a Windows path ("C:\dir", "C:/dir"), not a one-letter scheme ("a://host").
  if (/^[a-z]:[\\/](?!\/)/i.test(value)) {
    return value
  }
  // A URL: "scheme://…", or a special scheme without "//" (WHATWG reads "https:u:p@h" as
  // "https://u:p@h"). "u:pw@host/x" is not one: its "u:" is a user name, handled below.
  const scheme =
    /^[a-z][a-z0-9+.-]*:\/\//i.exec(value) ?? /^(?:https?|wss?|ftp|file):[\\/]*/i.exec(value)
  if (scheme) {
    try {
      const url = new URL(value)
      url.username = ''
      url.password = ''
      url.search = ''
      url.hash = ''
      return url.toString()
    } catch {
      // Not a URL any parser reads, so where its userinfo ends is unknown: drop up to the last "@".
      return withoutCredentialSlots(scheme[0], value.slice(scheme[0].length), 'all')
    }
  }
  // "//user:pw@host/x" names a host with no scheme of its own.
  if (value.startsWith('//')) {
    return withoutCredentialSlots('//', value.slice(2), 'firstSegment')
  }
  // A path keeps what was typed: "?" and "#" are characters of a name there.
  if (/^[\\/.~]/.test(value)) {
    return value
  }
  // No scheme: "user:pw@host/x" and "git@host:path" lose their userinfo, "host/x?token" its query.
  return withoutCredentialSlots('', value, 'firstSegment')
}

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
  // The written thing's own name: a project or Space result, or the Space a call created/changed.
  const named = [value, value.childSpace, value.space, value.project].find(
    item => isRecord(item) && typeof item.name === 'string' && item.name.length > 0,
  ) as { name: string } | undefined
  if (named) {
    names.name = named.name.slice(0, MAX_TARGET_VALUE)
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
  operationId?: string,
): Record<string, string | string[]> {
  if (!isRecord(payload)) {
    return {}
  }
  // canvas.focus names its node or Space one level down: { target: { nodeId } | { locator } }.
  const nested =
    operationId && nestedTargetOperationsForTests.has(operationId) && isRecord(payload.target)
      ? payload.target
      : undefined
  const locator = nested && isRecord(nested.locator) ? nested.locator : undefined
  const record = { ...locator, ...nested, ...payload }
  const target: Record<string, string | string[]> = {}
  for (const key of TARGET_KEYS) {
    const item = record[key]
    if (typeof item === 'string' && item.length > 0) {
      target[key] = item.slice(0, MAX_TARGET_VALUE)
    }
  }
  for (const key of SOURCE_KEYS) {
    const item = record[key]
    if (typeof item === 'string' && item.length > 0) {
      // A setting key and a branch name are names, kept as typed ("feature#12", "me@fix").
      // Neither can hold ":", so a value with one is not a name and is read as a source.
      const name = NAME_KEYS.has(key) && !item.includes(':')
      target[key] = (name ? item : sourceValue(item)).slice(0, MAX_TARGET_VALUE)
    }
  }
  if (typeof locator?.name === 'string' && locator.name) {
    target.name = locator.name.slice(0, MAX_TARGET_VALUE)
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

/** Fields whose values the record keeps (`from`/`to`): a node title and a task status. */
const VALUED_FIELDS: ReadonlySet<string> = new Set(['title', 'status'])

/**
 * What a successful write changed, from its own result: node.update's `previous` (each replaced
 * field by name), and the status change of task claim/release. Only a title and a status keep
 * their values; text, prompts and every other value are named, never copied.
 */
export function activityChanges(value: unknown): GrantActivityChange[] {
  if (!isRecord(value)) {
    return []
  }
  const changes: GrantActivityChange[] = []
  const short = (item: unknown) =>
    typeof item === 'string' ? item.slice(0, MAX_TARGET_VALUE) : item === null ? null : undefined
  const add = (field: string, from?: unknown, to?: unknown) => {
    const valued = VALUED_FIELDS.has(field)
    changes.push({
      field,
      ...(valued && short(from) !== undefined ? { from: short(from) } : {}),
      ...(valued && short(to) !== undefined ? { to: short(to) } : {}),
    })
  }
  const node = isRecord(value.node) ? value.node : {}
  const data = isRecord(node.data) ? node.data : {}
  if (isRecord(value.previous)) {
    const previous = value.previous
    for (const field of ['title', 'frame', 'labelColor']) {
      if (field in previous) {
        add(field, previous[field], node[field])
      }
    }
    if (isRecord(previous.data)) {
      for (const [field, before] of Object.entries(previous.data)) {
        add(field, before, data[field])
      }
    }
  } else if (isRecord(value.status) && value.changed === true) {
    add('status', value.status.from, value.status.to)
  }
  return changes.slice(0, MAX_TARGET_ITEMS)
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
  // An admitted dry run wrote nothing, so it is no part of "what changed"; a refused one is kept.
  if (!denied && (!RECORDED_ALLOWED_CLASSES.has(operationClass) || isDryRun(input.payload))) {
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
    ...(denied ? { reason } : { outcome: outcomeOf(operationId, result) }),
    ...(auth.control ? { level: auth.control.level } : {}),
    ...(isDryRun(input.payload) ? { dryRun: true as const } : {}),
    nodeId: auth.grant.nodeId,
    sessionId: auth.grant.sessionId,
    projectId: auth.grant.projectId || null,
    target: summarizeGrantTarget(
      input.payload,
      result.ok ? result.value : undefined,
      input.titles,
      operationId,
    ),
    ...changesField(result.ok ? result.value : undefined),
  }
}

/**
 * ok / failed / unknown: `unknown` when the change may have been made although the call failed (its
 * answer was lost, or Enter was pressed for a prompt that no turn confirmed). A call that succeeded
 * but reached no window says so: `delivered: false` (canvas.focus) or, for agent.reload,
 * `accepted: false` (no window took it). A reload a window
 * took is ok, also while its result has not arrived; one it reported as failed (`completed` and
 * not `ok`) is failed.
 */
function outcomeOf(
  operationId: string,
  result: { ok: boolean; value?: unknown; error?: { details?: unknown } },
): NonNullable<GrantActivityEntry['outcome']> {
  if (!result.ok) {
    const details = isRecord(result.error?.details) ? result.error.details : {}
    return readUnknownOutcome(result.error) || details.submitDispatchAttempted === true
      ? 'unknown'
      : 'failed'
  }
  const value = isRecord(result.value) ? result.value : {}
  if (value.delivered === false) {
    return 'not_delivered'
  }
  // Only a reload answers with these fields; another result that has them means something else.
  if (operationId !== 'agent.reload') {
    return 'ok'
  }
  if (value.accepted === false) {
    return 'not_delivered'
  }
  return value.completed === true && value.ok === false ? 'failed' : 'ok'
}

function changesField(value: unknown): { changes?: GrantActivityChange[] } {
  const changes = activityChanges(value)
  return changes.length ? { changes } : {}
}
