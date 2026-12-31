/** One session-grant call the Worker admitted (a mutation) or refused. */
export interface GrantActivityEntry {
  /** ISO timestamp of the decision. */
  at: string
  operationId: string
  /** Operation class: read, canvas, runtime, coordinate, configure, human or internal. */
  class: string
  decision: 'allowed' | 'denied'
  /**
   * For an allowed call: whether the operation then succeeded.
   * `not_delivered`: the call succeeded but no window took it (canvas.focus, agent.reload).
   * `unknown`: the call failed and the change may have been made. A newer Worker may write a value
   * that a reader does not know: show it as it is, never as `ok` or `failed`.
   */
  outcome?: 'ok' | 'failed' | 'not_delivered' | 'unknown'
  /** For a denial: details.reason of the refusal (operation_denied, field_denied, ...). */
  reason?: string
  /** Effective agent control level, when the request depended on it (configure operations). */
  level?: 'operator' | 'collaborator'
  /** True when the request asked for a preview (`dryRun: true`): nothing was written. */
  dryRun?: true
  nodeId: string | null
  sessionId: string
  projectId: string | null
  /**
   * What the request named: ids (nodeId, spaceId, pluginId, nodeIds, ...), a setting `key`/`keys`
   * (never the value), a plugin `directory`/`repository`, and the `name`/`names` of the project,
   * Space or nodes a write touched. Never prompt text, file contents or setting values.
   */
  target: Record<string, string | string[]>
  /**
   * What a successful write changed (newer Workers, on new entries): each changed field by name,
   * with `from` and `to` for a title and a task status. Never text, prompts or other values.
   */
  changes?: GrantActivityChange[]
}

export interface GrantActivityChange {
  /** `title`, `status`, `frame`, `labelColor`, or the changed data field (`text`, `requirement`, …). */
  field: string
  from?: string | null
  to?: string | null
}

export interface ListActivityInput {
  limit?: number
  nodeId?: string
  operationId?: string
  decision?: 'allowed' | 'denied'
  /** Only entries at or after this ISO time. */
  since?: string
  /** Only entries made by callers in this project (set by the Worker for a session grant). */
  projectId?: string
}

export interface ListActivityResult {
  /** Newest first. */
  entries: GrantActivityEntry[]
}
