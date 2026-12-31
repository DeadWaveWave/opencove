import type { ControlSurfaceInvokeRequest } from '../../../../shared/contracts/controlSurface'
import { createAppError, OpenCoveAppError } from '../../../../shared/errors/appError'
import { isConnectionRefused } from '../../../../shared/errors/connectionRefused'
import { unknownOutcomeDetails } from '../../../../shared/errors/unknownOutcome'
import {
  ControlSurfaceTimeoutError,
  invokeControlSurface,
  type ControlSurfaceRemoteEndpoint,
} from './controlSurfaceHttpClient'

/**
 * A request Home sends on to another Worker, for the value that Worker answers with.
 *
 * An error the other Worker answers is thrown as it is. Without a clear answer, a command may have been
 * done there, and the error says so (`unknownOutcomeDetails`); only a refused connection proves that
 * nothing arrived. Every change that Home sends on goes through here, so that no handler reports a lost
 * answer as "nothing happened".
 */
export async function invokeRemoteWorker<TResult>(
  endpoint: ControlSurfaceRemoteEndpoint,
  request: ControlSurfaceInvokeRequest,
  options: {
    /** The code when time runs out; else `worker.unavailable`, which terminal callers decide on. */
    timeoutCode?: 'worker.request_timeout'
    /** Doing the command twice is the same as doing it once: a lost answer needs no mark. */
    idempotent?: boolean
    /** Ends a query when its caller has left. */
    signal?: AbortSignal
    /** Called while the content of a file arrives. */
    onData?: () => void
  } = {},
): Promise<TResult> {
  const mark =
    request.kind === 'command' && !options.idempotent
      ? { details: unknownOutcomeDetails('home_to_worker') }
      : {}
  try {
    const { result } = await invokeControlSurface(endpoint, request, {
      signal: options.signal,
      onData: options.onData,
    })
    if (!result) {
      throw createAppError('worker.unavailable', {
        ...mark,
        debugMessage: `The other Worker gave no readable answer to ${request.id}.`,
      })
    }
    if (result.ok === false) {
      throw createAppError(result.error)
    }
    return result.value as TResult
  } catch (error) {
    if (error instanceof OpenCoveAppError) {
      throw error
    }
    if (options.timeoutCode && error instanceof ControlSurfaceTimeoutError) {
      throw createAppError(
        options.timeoutCode,
        request.kind === 'query' ? { details: { reason: 'read_timeout' } } : mark,
      )
    }
    throw createAppError('worker.unavailable', {
      ...(isConnectionRefused(error) ? {} : mark),
      debugMessage: error instanceof Error ? `${error.name}: ${error.message}` : undefined,
    })
  }
}

/** The session another Worker says it started. An answer without one leaves open what it started. */
export function startedRemoteSessionId(operation: string, result: { sessionId?: unknown }): string {
  const sessionId = typeof result?.sessionId === 'string' ? result.sessionId.trim() : ''
  if (!sessionId) {
    throw createAppError('worker.unavailable', {
      details: unknownOutcomeDetails('home_to_worker'),
      debugMessage: `Remote ${operation} returned an invalid session id.`,
    })
  }
  return sessionId
}
