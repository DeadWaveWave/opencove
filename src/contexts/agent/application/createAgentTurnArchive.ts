import { claudeFinalMessage } from '../../../shared/runtime/agentHook/claudeFinalMessage'
import {
  AGENT_TURN_ARCHIVE_LIMITS as limits,
  type AgentTurnArchive,
  type AgentTurnArchiveInput,
  type ArchivedAgentTurn,
  type AgentTurnArchiveReadResult,
  type ArchiveMembership,
} from './AgentTurnArchive'

export type StoredAgentTurnInput = Omit<ArchivedAgentTurn, 'seq'>
/** Internal storage boundary; exceptions are caught by the public port. */
export interface AgentTurnArchiveStorage {
  append(record: StoredAgentTurnInput): 'persisted' | 'retention_backlog'
  getExact(nodeId: string, turnId: string): ArchivedAgentTurn | undefined
  getExactBySession(sessionId: string, turnId: string): ArchivedAgentTurn | undefined
  getLatest(nodeId: string): ArchivedAgentTurn | undefined
  clearNode(nodeId: string): number
  sweep(now: number): boolean
  checkpoint(): void
  dispose(): void
}

export function createAgentTurnArchive(
  storage: AgentTurnArchiveStorage | null,
  now: () => number = Date.now,
  membership: ArchiveMembership = () => 'unknown',
): AgentTurnArchive {
  let enabled = storage !== null
  let entered = false
  const dispose = (): void => {
    enabled = false
    try {
      storage?.dispose()
    } catch {
      /* Optional storage must not interrupt shutdown. */
    }
  }
  const read = (get: () => ArchivedAgentTurn | undefined): AgentTurnArchiveReadResult => {
    if (!enabled || entered) {
      return { status: 'unavailable' }
    }
    entered = true
    try {
      const authority = membership()
      if (authority === 'unknown') {
        return { status: 'unavailable' }
      }
      const record = get()
      // A node that left the workspace keeps its rows until age, caps or clearNode remove them.
      return record && record.archivedAt >= now() - limits.ageMs
        ? { status: 'found', record: { ...record } }
        : { status: 'absent' }
    } catch {
      dispose()
      return { status: 'unavailable' }
    } finally {
      entered = false
    }
  }
  return {
    append(input: AgentTurnArchiveInput) {
      if (input.remote) {
        return { status: 'memory_only', reason: 'remote' }
      }
      if (!input.nodeId) {
        return { status: 'memory_only', reason: 'unbound' }
      }
      if (!enabled || entered) {
        return { status: 'memory_only', reason: 'unavailable' }
      }
      entered = true
      try {
        const content =
          input.message === null ? null : claudeFinalMessage(input.message, input.truncated)
        if (content === undefined) {
          throw new Error('invalid message')
        }
        // Explicit projection prevents accidental storage of extra private caller fields.
        const status = storage!.append({
          nodeId: input.nodeId,
          turnId: input.turnId,
          sessionId: input.sessionId,
          provider: input.provider,
          providerSessionId: input.providerSessionId,
          promptId: input.promptId,
          outcome: input.outcome,
          endedAt: input.endedAt,
          archivedAt: now(),
          message: content?.message ?? null,
          messageKind: input.messageKind,
          messageBytes: Buffer.byteLength(content?.message ?? '', 'utf8'),
          truncated: content?.truncated ?? input.truncated,
          superseded: input.superseded,
        })
        return status === 'persisted'
          ? { status }
          : { status: 'memory_only', reason: 'retention_backlog' }
      } catch {
        dispose()
        return { status: 'memory_only', reason: 'write_failed' }
      } finally {
        entered = false
      }
    },
    getExact: input => read(() => storage!.getExact(input.nodeId, input.turnId)),
    getExactBySession: input =>
      read(() => storage!.getExactBySession(input.sessionId, input.turnId)),
    getLatest: nodeId => read(() => storage!.getLatest(nodeId)),
    clearNode(nodeId) {
      if (!enabled || entered) {
        return { status: 'unavailable' }
      }
      entered = true
      try {
        return { status: 'cleared', removed: storage!.clearNode(nodeId) }
      } catch {
        dispose()
        return { status: 'unavailable' }
      } finally {
        entered = false
      }
    },
    sweep(time) {
      if (!enabled || entered) {
        return { status: 'unavailable' }
      }
      entered = true
      try {
        return { status: storage!.sweep(time) ? 'more' : 'complete' }
      } catch {
        dispose()
        return { status: 'unavailable' }
      } finally {
        entered = false
      }
    },
    checkpoint() {
      if (!enabled || entered) {
        return
      }
      entered = true
      try {
        storage!.checkpoint()
      } catch {
        dispose()
      } finally {
        entered = false
      }
    },
    dispose,
  }
}

export type ArchiveBudgetRow = { seq: number; messageBytes: number }
/** Reads only small candidate sets. Null means no safe eviction plan fits the append budget. */
export function planArchiveEviction(
  totals: { records: number; bytes: number },
  messageBytes: number,
  nodeRows: ArchiveBudgetRow[],
  oldest: ArchiveBudgetRow[],
): number[] | null {
  const victims = new Map<number, number>()
  let records = totals.records + 1
  let bytes = totals.bytes + messageBytes
  const remove = (row: ArchiveBudgetRow) => {
    if (victims.has(row.seq)) {
      return
    }
    victims.set(row.seq, row.messageBytes)
    records--
    bytes -= row.messageBytes
  }
  for (const row of nodeRows.slice(0, Math.max(0, nodeRows.length + 1 - limits.perNode))) {
    remove(row)
  }
  for (const row of oldest) {
    if (records <= limits.records && bytes <= limits.messageBytes) {
      break
    }
    remove(row)
  }
  return records > limits.records ||
    bytes > limits.messageBytes ||
    victims.size > limits.appendEvictions
    ? null
    : [...victims.keys()]
}
