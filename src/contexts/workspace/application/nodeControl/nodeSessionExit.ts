import { planAgentSessionExit } from '../../../agent/domain'
import { planTerminalSessionExit } from '../../../terminal/domain'
import {
  isNodeControlRevisionConflict,
  type NodeControlAppState,
  type NodeControlAppStateStore,
} from './nodeControlState'
import { createAppError } from '../../../../shared/errors/appError'

export type AgentSessionExitRecord = {
  sessionId: string
  exitCode: number
  endedAt: string
  /** The exit followed a stop request on this Worker (a terminal records it as a stop). */
  stopped?: boolean
}
export type AgentSessionExitOutcome = {
  sessionId: string
  outcome: 'recorded' | 'no_bound_node' | 'already_terminal' | 'conflict_exhausted'
}

type Classification = 'recorded' | 'no_bound_node' | 'already_terminal'

function planExits(
  state: NodeControlAppState,
  exits: readonly AgentSessionExitRecord[],
): { next: NodeControlAppState; outcomes: Map<string, Classification>; changed: boolean } {
  const outcomes = new Map<string, Classification>()
  let changed = false
  const exitBySession = new Map(exits.map(exit => [exit.sessionId, exit] as const))
  const workspaces = state.workspaces.map(workspace => {
    let workspaceChanged = false
    const nodes = workspace.nodes.map(node => {
      const exit = node.sessionId ? exitBySession.get(node.sessionId) : undefined
      if (!exit || exit.sessionId === '') {
        return node
      }
      // One exit, one holder: an agent's lifecycle or a terminal's run record.
      const plan = planAgentSessionExit(node, exit) ?? planTerminalSessionExit(node, exit)
      if (!plan) {
        // The holder is past its run (an ended agent or terminal): nothing is left to record, and
        // waiting for another binding would never apply it.
        outcomes.set(exit.sessionId, outcomes.get(exit.sessionId) ?? 'already_terminal')
        return node
      }
      outcomes.set(exit.sessionId, 'recorded')
      workspaceChanged = true
      return { ...node, ...plan }
    })
    if (!workspaceChanged) {
      return workspace
    }
    changed = true
    return { ...workspace, nodes }
  })
  for (const exit of exits) {
    if (!outcomes.has(exit.sessionId)) {
      outcomes.set(exit.sessionId, 'no_bound_node')
    }
  }
  return { next: changed ? { ...state, workspaces } : state, outcomes, changed }
}

/**
 * Records PTY exits of agent and terminal sessions in durable state with revision CAS. Nothing is written when
 * no exit applies, so a replayed or stale exit leaves the revision untouched.
 */
export async function recordAgentSessionExits(options: {
  store: NodeControlAppStateStore
  exits: readonly AgentSessionExitRecord[]
  assertActive?: () => void
}): Promise<AgentSessionExitOutcome[]> {
  const { store, exits } = options
  for (let attempt = 0; attempt < 3; attempt++) {
    options.assertActive?.()
    // eslint-disable-next-line no-await-in-loop -- A retry must observe the conflicting commit.
    const expectedRevision = await store.readAppStateRevision()
    // eslint-disable-next-line no-await-in-loop
    const persisted = await store.readAppState()
    if (!persisted) {
      // A Worker that hosts sessions for another canvas owner has no workspace state of its own.
      return exits.map(exit => ({ sessionId: exit.sessionId, outcome: 'no_bound_node' as const }))
    }
    const plan = planExits(persisted, exits)
    const toOutcomes = (fallback?: AgentSessionExitOutcome['outcome']): AgentSessionExitOutcome[] =>
      exits.map(exit => ({
        sessionId: exit.sessionId,
        outcome:
          fallback && plan.outcomes.get(exit.sessionId) === 'recorded'
            ? fallback
            : (plan.outcomes.get(exit.sessionId) ?? 'no_bound_node'),
      }))
    if (!plan.changed) {
      return toOutcomes()
    }
    options.assertActive?.()
    // eslint-disable-next-line no-await-in-loop
    const result = await store.writeAppState(plan.next, { expectedRevision })
    if (result.ok) {
      return toOutcomes()
    }
    if (!isNodeControlRevisionConflict(result.error)) {
      throw createAppError(result.error)
    }
    if (attempt === 2) {
      return toOutcomes('conflict_exhausted')
    }
  }
  return exits.map(exit => ({ sessionId: exit.sessionId, outcome: 'conflict_exhausted' }))
}
