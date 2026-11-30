import type { PersistenceStore } from '../../../platform/persistence/sqlite/PersistenceStore'
import { createWorkerAgentTurnArchiveRuntime } from './agentTurnArchiveRuntime'
import { createWorkerAgentRunState } from './ptyStream/ptyStreamAgentRunState'

/** Compose the Worker's history and run-state owners with its explicit diagnostics directory. */
export function createWorkerAgentRuntime(
  epoch: Parameters<typeof createWorkerAgentRunState>[0],
  options: { enableAgentTurnArchive?: boolean; userDataPath: string },
  getPersistenceStore: () => Promise<PersistenceStore>,
) {
  const turnArchive = createWorkerAgentTurnArchiveRuntime({
    enabled: options.enableAgentTurnArchive === true,
    userDataPath: options.userDataPath,
    getPersistenceStore,
  })
  const agentRuns = createWorkerAgentRunState(
    epoch,
    Date.now,
    options.enableAgentTurnArchive
      ? {
          archive: turnArchive.port,
          membership: turnArchive.membership,
          isRemote: turnArchive.isRemote,
        }
      : {},
    options.userDataPath,
  )
  return { turnArchive, agentRuns }
}
