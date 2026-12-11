/** One session-grant call the Worker admitted (a mutation) or refused. */
export interface GrantActivityEntry {
  /** ISO timestamp of the decision. */
  at: string
  operationId: string
  /** Operation class: read, canvas, runtime, coordinate, configure, human or internal. */
  class: string
  decision: 'allowed' | 'denied'
  /** For an allowed call: whether the operation then succeeded. */
  outcome?: 'ok' | 'failed'
  /** For a denial: details.reason of the refusal (operation_denied, field_denied, ...). */
  reason?: string
  /** Effective agent control level, when the request depended on it (configure operations). */
  level?: 'operator' | 'collaborator'
  nodeId: string | null
  sessionId: string
  projectId: string | null
  /** Ids named by the request (nodeId, spaceId, pluginId, ...); never free text. */
  target: Record<string, string>
}

export interface ListActivityInput {
  limit?: number
  nodeId?: string
  operationId?: string
  decision?: 'allowed' | 'denied'
}

export interface ListActivityResult {
  /** Newest first. */
  entries: GrantActivityEntry[]
}
