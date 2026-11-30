import type {
  AgentTurnArchive,
  ArchiveMembership,
} from '../../../../contexts/agent/application/AgentTurnArchive'
import { randomUUID } from 'node:crypto'
import { AgentRunStateRuntime } from '../../../../contexts/agent/application/AgentRunStateRuntime'
import { AgentRunStateRegistry } from '../../../../contexts/agent/application/AgentRunStateRegistry'
import type { TerminalSessionStateEvent } from '../../../../shared/contracts/dto'
import type { SessionState } from './ptyStreamState'
import { createAgentRunDiagnosticSink } from './agentRunDiagnostics'

export function createWorkerAgentRunState(
  epoch = randomUUID(),
  now = Date.now,
  history: {
    archive?: AgentTurnArchive
    membership?: ArchiveMembership
    isRemote?: (locator: { nodeId: string } | { sessionId: string }) => boolean
  } = {},
  userDataPath = process.env.OPENCOVE_USER_DATA_DIR?.trim(),
): AgentRunStateRuntime {
  return new AgentRunStateRuntime(
    new AgentRunStateRegistry({
      ...history,
      epoch,
      now,
      createTurnId: randomUUID,
      onDegraded: createAgentRunDiagnosticSink(userDataPath),
      schedule: (callback, delay) => {
        const timer = setTimeout(callback, delay)
        timer.unref()
        return () => clearTimeout(timer)
      },
    }),
    now,
  )
}
export function connectAgentRunStateTransport(
  runtime: AgentRunStateRuntime,
  ensureSession: (id: string) => SessionState,
  broadcast: (event: TerminalSessionStateEvent) => void,
): void {
  const baseline = runtime.registry.list()
  runtime.registry.subscribe(
    { epoch: baseline.epoch, afterSeq: baseline.seq },
    { types: ['agent.state_changed'] },
    event => {
      if (event.type === 'resync_required') {
        return
      }
      const session = ensureSession(event.snapshot.sessionId)
      const projection = runtime.project(event.snapshot)
      session.agentStateBySource.clear()
      session.agentStateBySource.set(projection.source!, projection)
      broadcast(projection)
    },
  )
}
