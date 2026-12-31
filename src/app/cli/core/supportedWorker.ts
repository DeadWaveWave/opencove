import { isSupportedPeerVersion, unsupportedWorkerError } from '../../../shared/compat/peerVersion'
import type { Connection } from './context'
import { CliError } from './errors'
import type { CliIo } from './io'
import { invoke } from './transport'

/** What a Worker from before the capabilities read answers it with. */
const NO_CAPABILITIES_READ = 'Unknown control surface query: system.capabilities'

/**
 * The one check before the CLI sends a Worker anything else, for a stream as for a request. A
 * profile's connection file names the version of its Worker; at an address the Worker is asked, and
 * so it is when the file names an old one, because the file may be left over from a Worker that is
 * gone. A Worker that gives no answer fails here as the command's own first request would.
 */
export async function requireSupportedWorker(
  connection: Connection,
  io: Pick<CliIo, 'fetch' | 'signal'>,
  timeoutMs: number,
): Promise<void> {
  if (isSupportedPeerVersion(connection.profileWorkerVersion)) {
    return
  }
  const reported = await invoke(
    connection,
    { kind: 'query', id: 'system.capabilities', payload: {} },
    { timeoutMs, fetch: io.fetch, signal: io.signal },
  ).then(
    answer => (answer as { appVersion?: unknown } | null)?.appVersion,
    error => {
      if (error instanceof CliError && error.debugMessage === NO_CAPABILITIES_READ) {
        return null
      }
      throw error
    },
  )
  const isOnThisComputer = connection.profileWorkerVersion !== undefined
  const refusal = unsupportedWorkerError(isOnThisComputer ? null : connection.endpoint, reported)
  if (refusal) {
    throw new CliError(refusal.code, 5, refusal.message, undefined, refusal.details)
  }
}
