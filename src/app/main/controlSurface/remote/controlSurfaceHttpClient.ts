import { remoteSpawnObservation } from '../remoteSpawnObservation'
import { canvasSpawnIdentity, canvasSpawnOperations } from '../sessionSpawnIdentityContext'
import type {
  ControlSurfaceInvokeRequest,
  ControlSurfaceInvokeResult,
} from '../../../../shared/contracts/controlSurface'
import {
  askForFileContent,
  decodeFileBytes,
  readResponseText,
  readsFileContent,
} from '../../../../shared/contracts/controlSurface/fileContent'
import { CLIENT_VERSION_HEADERS } from '../../../../shared/contracts/controlSurface/clientVersion'

export interface ControlSurfaceRemoteEndpoint {
  hostname: string
  port: number
  token: string
}

/** `timeoutMs`: how long the caller waits for the Worker to say which version it runs. */
export type ControlSurfaceRemoteEndpointResolver = (options?: {
  timeoutMs?: number
}) => Promise<ControlSurfaceRemoteEndpoint | null>

/** The endpoint sent nothing for as long as a request waits; what it did with it is not known. */
export class ControlSurfaceTimeoutError extends Error {
  public constructor(timeoutMs: number) {
    super(`No answer within ${timeoutMs} ms.`)
    this.name = 'ControlSurfaceTimeoutError'
  }
}

export async function invokeControlSurface(
  endpoint: ControlSurfaceRemoteEndpoint,
  request: ControlSurfaceInvokeRequest,
  options: {
    /** For the whole request, or since the last data when it reads the content of a file. */
    timeoutMs?: number
    signal?: AbortSignal
    /** Called when data arrives of a request that reads the content of a file. */
    onData?: () => void
  } = {},
): Promise<{ httpStatus: number; result: ControlSurfaceInvokeResult<unknown> | null }> {
  // Caller cancellation applies only to reads; accepted mutations retain their deadline.
  const callerSignal = request.kind === 'query' ? options.signal : undefined
  const controller = new AbortController()
  const timeoutMs = options.timeoutMs ?? 15_000
  const timer = setTimeout(
    () => controller.abort(new ControlSurfaceTimeoutError(timeoutMs)),
    timeoutMs,
  )

  try {
    callerSignal?.throwIfAborted()
    const url = `http://${endpoint.hostname}:${endpoint.port}/invoke`
    if (canvasSpawnOperations.has(request.id)) {
      const nodeId = canvasSpawnIdentity.getStore()?.nodeId
      if (nodeId) {
        remoteSpawnObservation.getStore()?.(nodeId)
      }
    }
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${endpoint.token}`,
        'content-type': 'application/json',
        ...CLIENT_VERSION_HEADERS,
      },
      body: JSON.stringify(
        canvasSpawnOperations.has(request.id) && canvasSpawnIdentity.getStore()
          ? {
              ...request,
              payload: {
                ...(request.payload as object),
                workerSpawnIdentity: (() => {
                  const identity = canvasSpawnIdentity.getStore()!
                  return {
                    projectId: identity.projectId,
                    spaceId: identity.spaceId,
                    nodeId: identity.nodeId,
                  }
                })(),
              },
            }
          : askForFileContent(request),
      ),
      signal: callerSignal ? AbortSignal.any([controller.signal, callerSignal]) : controller.signal,
    })

    const received = () => {
      timer.refresh()
      options.onData?.()
    }
    const raw = readsFileContent(request.id)
      ? await readResponseText(response, received)
      : await response.text()
    callerSignal?.throwIfAborted()
    const parsed = raw.trim().length > 0 ? (JSON.parse(raw) as unknown) : null

    const result =
      parsed &&
      typeof parsed === 'object' &&
      (parsed as Record<string, unknown>).__opencoveControlEnvelope === true
        ? decodeFileBytes(request.id, parsed as ControlSurfaceInvokeResult<unknown>)
        : null

    return { httpStatus: response.status, result }
  } finally {
    clearTimeout(timer)
  }
}
