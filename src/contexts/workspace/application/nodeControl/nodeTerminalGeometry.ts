import {
  isNodeControlRevisionConflict,
  type NodeControlAppState,
  type NodeControlAppStateStore,
} from './nodeControlState'
import {
  isLiveSessionId,
  nodeKindHostsPtySession,
} from '../../../../shared/contracts/nodeKindDescriptors'
import { createAppError } from '../../../../shared/errors/appError'

export type TerminalGeometryRecord = { sessionId: string; cols: number; rows: number }
export type TerminalGeometryOutcome = {
  sessionId: string
  outcome: 'recorded' | 'unchanged' | 'no_bound_node' | 'conflict_exhausted'
}

function planGeometries(
  state: NodeControlAppState,
  records: readonly TerminalGeometryRecord[],
): { next: NodeControlAppState; outcomes: Map<string, 'recorded' | 'unchanged'> } {
  const outcomes = new Map<string, 'recorded' | 'unchanged'>()
  const bySession = new Map(
    records
      .filter(record => isLiveSessionId(record.sessionId))
      .map(record => [record.sessionId, record] as const),
  )
  let changed = false
  const workspaces = state.workspaces.map(workspace => {
    let workspaceChanged = false
    const nodes = workspace.nodes.map(node => {
      const record = node.sessionId ? bySession.get(node.sessionId) : undefined
      if (!record || !nodeKindHostsPtySession(node.kind)) {
        return node
      }
      if (
        node.terminalGeometry?.cols === record.cols &&
        node.terminalGeometry.rows === record.rows
      ) {
        outcomes.set(record.sessionId, outcomes.get(record.sessionId) ?? 'unchanged')
        return node
      }
      outcomes.set(record.sessionId, 'recorded')
      workspaceChanged = true
      return { ...node, terminalGeometry: { cols: record.cols, rows: record.rows } }
    })
    if (!workspaceChanged) {
      return workspace
    }
    changed = true
    return { ...workspace, nodes }
  })
  return { next: changed ? { ...state, workspaces } : state, outcomes }
}

/**
 * Records the committed geometry of live sessions in durable state with revision CAS: one write
 * for every session that differs, none when nothing does. A session that no node is bound to
 * reports `no_bound_node` so the caller can keep it until a state binds it.
 */
export async function recordTerminalGeometries(options: {
  store: NodeControlAppStateStore
  records: readonly TerminalGeometryRecord[]
}): Promise<TerminalGeometryOutcome[]> {
  const { store, records } = options
  for (let attempt = 0; attempt < 3; attempt++) {
    // eslint-disable-next-line no-await-in-loop -- A retry must observe the conflicting commit.
    const expectedRevision = await store.readAppStateRevision()
    // eslint-disable-next-line no-await-in-loop
    const persisted = await store.readAppState()
    if (!persisted) {
      return records.map(record => ({ sessionId: record.sessionId, outcome: 'no_bound_node' }))
    }
    const plan = planGeometries(persisted, records)
    const toOutcomes = (exhausted: boolean): TerminalGeometryOutcome[] =>
      records.map(record => {
        const planned = plan.outcomes.get(record.sessionId)
        return {
          sessionId: record.sessionId,
          outcome:
            planned === 'recorded' && exhausted
              ? 'conflict_exhausted'
              : (planned ?? 'no_bound_node'),
        }
      })
    if (plan.next === persisted) {
      return toOutcomes(false)
    }
    // eslint-disable-next-line no-await-in-loop
    const result = await store.writeAppState(plan.next, { expectedRevision })
    if (result.ok) {
      return toOutcomes(false)
    }
    if (!isNodeControlRevisionConflict(result.error)) {
      throw createAppError(result.error)
    }
    if (attempt === 2) {
      return toOutcomes(true)
    }
  }
  return records.map(record => ({ sessionId: record.sessionId, outcome: 'conflict_exhausted' }))
}
