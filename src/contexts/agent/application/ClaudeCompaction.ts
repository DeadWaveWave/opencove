import { transitionAgentRun, type AgentRunObservation } from '../domain/agentRunState'
import type { AgentRunEntry } from './AgentRunStateEntry'

export type ClaudeCompaction = {
  emittedAtMs?: number
  turnId?: string
  completedTurnId?: string
  receipt: AgentRunEntry['model']['lastTurnEnd']
  resume: Pick<AgentRunObservation, 'state' | 'blockedReason' | 'blockedSummary'>
}

/** Compaction is hook-observed work, not a prompt submission or a turn completion. */
export function updateClaudeCompaction(
  entry: AgentRunEntry,
  observation: AgentRunObservation,
  now: number,
  createTurnId: () => string,
): ReturnType<typeof transitionAgentRun> | undefined {
  if (observation.source !== 'claude_hook') {
    return undefined
  }
  const name = observation.hookEventName
  if (name !== 'PreCompact' && name !== 'PostCompact') {
    return undefined
  }
  const current = entry.model
  const prior = entry.compaction
  const at = current.observations.claude_hook?.emittedAtMs
  if (at !== undefined && observation.emittedAtMs !== undefined && observation.emittedAtMs < at) {
    return { model: current, ended: null }
  }
  if (name === 'PreCompact') {
    entry.compaction ??= {
      emittedAtMs: observation.emittedAtMs,
      turnId: current.snapshot.turn?.id,
      completedTurnId: current.snapshot.lastEndedTurn?.id,
      receipt: current.lastTurnEnd,
      resume: {
        state: current.snapshot.state,
        blockedReason: current.snapshot.blockedReason,
        blockedSummary: current.snapshot.blockedSummary,
      },
    }
  } else {
    if (
      prior?.emittedAtMs !== undefined &&
      (observation.emittedAtMs === undefined || observation.emittedAtMs <= prior.emittedAtMs)
    ) {
      return { model: current, ended: null }
    }
    entry.compaction = undefined
    observation = {
      ...observation,
      // A completed maintenance operation cannot finish an active prompt or permission wait.
      ...(current.snapshot.turn && prior?.turnId === current.snapshot.turn.id
        ? prior.resume
        : { state: current.snapshot.turn ? 'working' : 'idle' }),
      ...(!prior
        ? ({
            state: 'unknown',
            degraded: true,
            degradationReason: 'compaction_hook_missing',
          } as const)
        : {}),
    }
  }
  const result = transitionAgentRun(current, observation, now, createTurnId)
  if (
    name === 'PostCompact' &&
    prior?.resume.state === 'idle' &&
    result.model.snapshot.state === 'idle' &&
    !result.model.snapshot.turn &&
    current.snapshot.lastEndedTurn?.id === prior.completedTurnId
  ) {
    // Restore an existing Stop proof after maintenance, without inventing a new turn end.
    result.model.lastTurnEnd = prior.receipt
  }
  return result
}
