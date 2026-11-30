import type { AgentTurnArchive, ArchiveMembership } from '../AgentTurnArchive'
import type { AgentRunSnapshot } from '../../domain/agentRunState'
import type { AgentRunDegradationReason } from '../../domain/agentRunDegradation'

export type AgentRunDegradationSink = (event: {
  reason: AgentRunDegradationReason
  provider: AgentRunSnapshot['provider']
  sessionId: string
}) => void

export interface AgentRunStatePorts {
  epoch: string
  now: () => number
  createTurnId: () => string
  /** Asynchronous callback; returns cancellation. Owned by the Worker, not a listener. */
  schedule: (callback: () => void, delayMs: number) => () => void
  retention?: number
  archive?: AgentTurnArchive
  membership?: ArchiveMembership
  isRemote?: (locator: { nodeId: string } | { sessionId: string }) => boolean
  onSubscriberError?: (error: unknown) => void
  onDegraded?: AgentRunDegradationSink
}
