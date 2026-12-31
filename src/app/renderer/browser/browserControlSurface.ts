import { CLIENT_VERSION_HEADERS } from '@shared/contracts/controlSurface/clientVersion'
import { createAppError } from '@shared/errors/appError'
import { reviveRendererAppError } from '@shared/errors/rendererAppError'
import { RendererTransportError } from '@shared/errors/rendererTransportError'
import type {
  ControlSurfaceInvokeRequest,
  ControlSurfaceInvokeResult,
} from '@shared/contracts/controlSurface'
import { askForFileContent, decodeFileBytes } from '@shared/contracts/controlSurface/fileContent'

function resolveQueryToken(): string | null {
  if (typeof window === 'undefined') {
    return null
  }

  const params = new URLSearchParams(window.location.search)
  const token = params.get('token')
  return token && token.trim().length > 0 ? token.trim() : null
}

export function getBrowserQueryToken(): string | null {
  return resolveQueryToken()
}

// Identical queries that are already in flight share one HTTP request: during a project switch
// several components ask for the same snapshot or status at once. Each caller parses its own
// copy of the response. Commands are never shared, and a command makes later queries start a
// fresh request so they cannot observe a response from before the command.
const inFlightQueries = new Map<string, Promise<{ raw: string; status: number }>>()

function fetchInvokeResponse(
  request: ControlSurfaceInvokeRequest,
): Promise<{ raw: string; status: number }> {
  const body = JSON.stringify(askForFileContent(request))
  if (request.kind !== 'query') {
    inFlightQueries.clear()
    return postInvoke(body)
  }
  const existing = inFlightQueries.get(body)
  if (existing) {
    return existing
  }
  const pending = postInvoke(body).finally(() => {
    if (inFlightQueries.get(body) === pending) {
      inFlightQueries.delete(body)
    }
  })
  inFlightQueries.set(body, pending)
  return pending
}

async function postInvoke(body: string): Promise<{ raw: string; status: number }> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    ...CLIENT_VERSION_HEADERS,
  }

  const token = resolveQueryToken()
  if (token) {
    headers.authorization = `Bearer ${token}`
  }

  try {
    const response = await fetch('/invoke', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body,
    })
    return { raw: await response.text(), status: response.status }
  } catch {
    // A browser does not tell a refused connection from one that broke after the request was sent.
    throw new RendererTransportError()
  }
}

export async function invokeBrowserControlSurface<TValue>(
  request: ControlSurfaceInvokeRequest,
  validateValue?: (value: unknown) => boolean,
): Promise<TValue> {
  try {
    return await requestValue(request, validateValue)
  } catch (error) {
    // Only a command may have made a change: a read without a clear answer is a missing answer.
    if (request.kind === 'query' && error instanceof RendererTransportError) {
      throw createAppError('worker.unavailable')
    }
    throw error
  }
}

async function requestValue<TValue>(
  request: ControlSurfaceInvokeRequest,
  validateValue?: (value: unknown) => boolean,
): Promise<TValue> {
  const { raw } = await fetchInvokeResponse(request)
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    // A body that is not a JSON envelope proves nothing about whether a command ran.
    throw new RendererTransportError()
  }
  const result =
    parsed &&
    typeof parsed === 'object' &&
    Object.hasOwn(parsed, '__opencoveControlEnvelope') &&
    (parsed as Record<string, unknown>).__opencoveControlEnvelope === true
      ? decodeFileBytes(request.id, parsed as ControlSurfaceInvokeResult<TValue>)
      : null

  if (!result) {
    throw new RendererTransportError()
  }

  if (result.ok === false) {
    throw reviveRendererAppError(result.error)
  }
  // JSON omits undefined properties: a successful void command has no value key.
  // Callers that require a payload validate its domain shape separately.
  if (result.ok !== true || (validateValue && !validateValue(result.value))) {
    throw new RendererTransportError()
  }

  return result.value
}
