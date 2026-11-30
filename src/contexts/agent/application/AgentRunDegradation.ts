import type { AgentRunEntry } from './AgentRunStateEntry'
import type { AgentRunDegradationSink } from './ports/AgentRunStatePorts'

/** The publication cell is shared by captured entries, including reentrant publications. */
export function reportAgentRunDegradation(
  entry: AgentRunEntry,
  sink?: AgentRunDegradationSink,
): void {
  const snapshot = entry.model.snapshot
  const previous = entry.publishedQuality.value
  entry.publishedQuality.value = snapshot.quality
  if (previous === 'degraded' || snapshot.quality !== 'degraded') {
    return
  }
  try {
    sink?.({
      reason: entry.model.degradationReason ?? 'generation_reset',
      provider: snapshot.provider,
      sessionId: snapshot.sessionId.slice(0, 8).replace(/[^A-Za-z0-9_-]/gu, '?'),
    })
  } catch {
    /* Diagnostics cannot affect state publication or delivery. */
  }
}
