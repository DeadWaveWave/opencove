import type { Client } from './client'
import type { PersistWriteResult } from '@shared/contracts/dto'
import type { PersistedAppState } from '@contexts/workspace/presentation/renderer/types'

/** The revisionConflict envelope both the Web and the Desktop (remote) adapters recognise. */
const revisionConflict = () => ({
  code: 'persistence.invalid_state',
  debugMessage: 'revision conflict',
  details: { reason: 'revisionConflict' },
})

export interface HotWriter {
  /** Number of upcoming writeState calls that lose a race against an external commit. */
  hot: number
  /** Every writeState call the client made, including rejected ones. */
  attempts: number
  conflicts: number
  /** Every writeAppState call the renderer made on the persistence API, one per publication. */
  calls: number
  /** Return `failWith` from the persistence API for the next `failures` calls, before the store. */
  failures: number
  failWith: PersistWriteResult
  /** The state a hot external writer commits (default: a third-party rename). */
  externalCommit: (client: Client) => void
}

/**
 * Compare-and-swap like the real Worker: a write against a stale base revision is rejected. A hot
 * external writer commits between the client's read and its write, so the write loses the race.
 */
export function installHotWriter(client: Client): HotWriter {
  const writer: HotWriter = {
    hot: 0,
    attempts: 0,
    conflicts: 0,
    calls: 0,
    failures: 0,
    failWith: {
      ok: false,
      reason: 'io',
      outcome: 'notSubmitted',
      error: { code: 'persistence.io_failed', debugMessage: 'SQLITE_BUSY: database is locked' },
    },
    externalCommit: c => {
      c.server.model.thirdParty()
      c.server.notifyCommit()
    },
  }
  const invoke = client.server.invoke.bind(client.server)
  client.server.invoke = async (id, payload) => {
    if (id === 'sync.writeState') {
      writer.attempts++
      if (writer.hot > 0) {
        writer.hot--
        writer.externalCommit(client)
      }
      const base = payload.baseRevision
      if (typeof base === 'number' && base !== client.server.model.revision) {
        writer.conflicts++
        throw revisionConflict()
      }
    }
    return await invoke(id, payload)
  }
  const persistence = window.opencoveApi.persistence
  const writeAppState = persistence.writeAppState.bind(persistence)
  persistence.writeAppState = async input => {
    writer.calls++
    if (writer.failures > 0) {
      writer.failures--
      return writer.failWith
    }
    return await writeAppState(input)
  }
  return writer
}

/** Another client closes the terminal; the shared state drops it. */
export function externalClose(client: Client): void {
  const model = client.server.model
  model.value.terminalPresent = false
  model.history.set(++model.revision, { ...model.value })
  model.verificationHistory.set(model.revision, model.verified)
  client.server.notifyCommit()
}

/** Another client saves its first terminal display baseline. */
export function externalBaseline(
  client: Client,
  reference: NonNullable<PersistedAppState['settings']['terminalDisplayReference']>,
): void {
  const model = client.server.model
  client.server.template.settings.terminalDisplayReference = reference
  model.history.set(++model.revision, { ...model.value })
  model.verificationHistory.set(model.revision, model.verified)
  client.server.notifyCommit()
}
