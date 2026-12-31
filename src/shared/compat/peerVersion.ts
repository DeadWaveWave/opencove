import { OWN_VERSION } from '../contracts/controlSurface/clientVersion'
import { createAppError, type OpenCoveAppError } from '../errors/appError'
import {
  WORKER_TOO_OLD_REASON,
  workerTooOldMessage,
  type WorkerTooOldDetails,
} from '../errors/workerTooOldError'
import { peerSupport } from './compatRegistry.json'

/** The oldest release that this one works with; `pnpm compat:check` keeps the number right. */
export const OLDEST_SUPPORTED_PEER_VERSION: string = peerSupport.oldest

// A nightly build counts as its stable version, so what follows the three numbers is not compared.
const VERSION = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:-[0-9A-Za-z.-]{1,64})?$/

function readVersion(value: unknown): number[] | null {
  const match = typeof value === 'string' ? VERSION.exec(value) : null
  return match ? match.slice(1).map(Number) : null
}

/**
 * Every build since 0.3.2 carries its version, development builds included. A peer that names none,
 * or something else than a version, is therefore older than any that is supported.
 */
export function isSupportedPeerVersion(reported: unknown): boolean {
  const peer = readVersion(reported)
  const oldest = readVersion(OLDEST_SUPPORTED_PEER_VERSION)
  if (!peer || !oldest) {
    return false
  }
  const index = oldest.findIndex((part, position) => part !== peer[position])
  return index === -1 || peer[index]! > oldest[index]!
}

/**
 * The refusal of a Worker that is too old, or null. `worker` is a name or an address, or null for
 * the Worker on this computer; `reported` is the version it names.
 */
export function unsupportedWorkerError(
  worker: string | null,
  reported: unknown,
): OpenCoveAppError | null {
  if (isSupportedPeerVersion(reported)) {
    return null
  }
  const descriptor = {
    code: 'common.protocol_incompatible' as const,
    details: {
      reason: WORKER_TOO_OLD_REASON,
      worker,
      workerVersion: readVersion(reported) ? (reported as string) : null,
      ownVersion: OWN_VERSION,
      oldestVersion: OLDEST_SUPPORTED_PEER_VERSION,
    } satisfies WorkerTooOldDetails & { reason: string },
  }
  return createAppError({ ...descriptor, debugMessage: workerTooOldMessage(descriptor) })
}

/** Call before the first request that does any work. */
export function assertSupportedWorkerVersion(worker: string | null, reported: unknown): void {
  const refusal = unsupportedWorkerError(worker, reported)
  if (refusal) {
    throw refusal
  }
}
