import { CLIENT_VERSION_HEADERS } from '../../shared/contracts/controlSurface/clientVersion'
import { DEFAULT_TIMEOUT_MS } from './constants.mjs'

export async function invokeControlSurface(connection, request, options) {
  const controller = new AbortController()
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const url = `http://${connection.hostname}:${connection.port}/invoke`
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${connection.token}`,
        'content-type': 'application/json',
        ...CLIENT_VERSION_HEADERS,
      },
      body: JSON.stringify(request),
      signal: controller.signal,
    })

    const raw = await response.text()
    const parsed = raw.trim().length > 0 ? JSON.parse(raw) : null
    return { httpStatus: response.status, result: parsed }
  } finally {
    clearTimeout(timer)
  }
}
