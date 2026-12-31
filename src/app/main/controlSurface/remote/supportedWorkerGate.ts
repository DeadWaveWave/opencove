import { assertSupportedWorkerVersion } from '../../../../shared/compat/peerVersion'
import type { ControlSurfaceInvokeRequest } from '../../../../shared/contracts/controlSurface'
import { createAppError, OpenCoveAppError } from '../../../../shared/errors/appError'
import { isConnectionRefused } from '../../../../shared/errors/connectionRefused'
import { isUnknownControlSurfaceOperationError } from '../handlers/topologyHandlerPayloads'
import {
  ControlSurfaceTimeoutError,
  invokeControlSurface,
  type ControlSurfaceRemoteEndpoint,
} from './controlSurfaceHttpClient'

const REMEMBER_MS = 60_000

const CAPABILITIES: ControlSurfaceInvokeRequest = {
  kind: 'query',
  id: 'system.capabilities',
  payload: null,
}

export interface WorkerPeer {
  /** How the refusal calls the Worker. */
  name: string
  connection: ControlSurfaceRemoteEndpoint
  /** Added to the details when the Worker cannot be asked. */
  endpointId?: string
}

export interface WorkerCheckOptions {
  timeoutMs?: number
  /** The code when time runs out; else `worker.unavailable`. */
  timeoutCode?: 'worker.request_timeout'
}

/** The version the Worker names, or null when it is from before it could be asked. */
async function readReportedVersion(peer: WorkerPeer, timeoutMs?: number): Promise<unknown> {
  const { result } = await invokeControlSurface(peer.connection, CAPABILITIES, { timeoutMs })
  if (!result) {
    throw new Error('The Worker gave no readable answer to system.capabilities.')
  }
  if (result.ok) {
    return (result.value as { appVersion?: unknown } | null)?.appVersion
  }
  if (isUnknownControlSurfaceOperationError(result.error, CAPABILITIES.id)) {
    return null
  }
  throw createAppError(result.error)
}

function unansweredCheck(peer: WorkerPeer, options: WorkerCheckOptions, error: unknown) {
  const endpoint = peer.endpointId ? { endpointId: peer.endpointId } : {}
  if (options.timeoutCode && error instanceof ControlSurfaceTimeoutError) {
    return createAppError(options.timeoutCode, { details: { reason: 'read_timeout', ...endpoint } })
  }
  return createAppError('worker.unavailable', {
    details: {
      reason: isConnectionRefused(error) ? 'connection_refused' : 'connection_failed',
      ...endpoint,
    },
    debugMessage: error instanceof Error ? `${error.name}: ${error.message}` : undefined,
  })
}

/**
 * The one check before this process works with another Worker. It throws when that Worker is too old,
 * and also when it cannot be asked: then nobody knows. The answer is remembered for a minute; a
 * refusal is not, so an updated Worker is usable at once.
 */
export function createSupportedWorkerGate(now: () => number = Date.now) {
  const supportedSince = new Map<string, number>()
  const asking = new Map<string, Promise<void>>()

  const ask = async (peer: WorkerPeer, worker: string, timeoutMs?: number): Promise<void> => {
    const askedAt = now()
    assertSupportedWorkerVersion(peer.name, await readReportedVersion(peer, timeoutMs))
    supportedSince.set(worker, askedAt)
  }

  return async (peer: WorkerPeer, options: WorkerCheckOptions = {}): Promise<void> => {
    const { hostname, port, token } = peer.connection
    const worker = JSON.stringify([hostname, port, token])
    const since = supportedSince.get(worker)
    if (since !== undefined && now() - since < REMEMBER_MS) {
      return
    }
    supportedSince.delete(worker)
    // Only callers that wait equally long share a question: a short wait must not fail a long one.
    const question = JSON.stringify([worker, options.timeoutMs])
    let answer = asking.get(question)
    if (!answer) {
      answer = ask(peer, worker, options.timeoutMs).finally(() => asking.delete(question))
      asking.set(question, answer)
    }
    try {
      await answer
    } catch (error) {
      throw error instanceof OpenCoveAppError ? error : unansweredCheck(peer, options, error)
    }
  }
}
