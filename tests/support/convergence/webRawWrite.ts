import { invokeBrowserControlSurface } from '@app/renderer/browser/browserControlSurface'
import {
  classifyWriteResult,
  persistenceWriteFailure,
  submitPersistenceWrite,
} from '@shared/sync/persistenceWriteOutcome'
import type { PersistWriteResult } from '@shared/contracts/dto'

// #889: the Web client no longer has a raw state write (it approves roots from data), so a raw
// replacement made by another client is simulated here, straight over the control surface the way
// the CLI or a script would do it. The client then learns of the replacement as it does in
// production, by reading the state again, not through a method of its own.
export function withWebRawWrite<TApi extends { readAppState: () => Promise<unknown> }>(
  api: TApi,
): TApi & {
  writeWorkspaceStateRaw: (payload: {
    raw: string
  }) => Promise<ReturnType<typeof classifyWriteResult>>
} {
  return {
    ...api,
    writeWorkspaceStateRaw: async payload => {
      try {
        const result = await submitPersistenceWrite(() =>
          invokeBrowserControlSurface<PersistWriteResult>({
            kind: 'command',
            id: 'sync.writeWorkspaceStateRaw',
            payload,
          }),
        )
        const outcome = classifyWriteResult(result)
        if (outcome.ok) {
          await api.readAppState()
        }
        return outcome
      } catch (error) {
        return persistenceWriteFailure(error)
      }
    },
  }
}
