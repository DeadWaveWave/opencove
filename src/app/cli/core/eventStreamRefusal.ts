import { isCanvasUnreachable } from '../../../shared/errors/canvasReachError'
import { authorizationError } from './authorizationError'
import type { CliError } from './errors'

/** A 403 on an event stream that carries a canvas_unreachable envelope, as the CLI error to throw. */
export async function canvasUnreachableStreamError(
  response: Response,
): Promise<CliError | undefined> {
  if (response.status !== 403) {
    return undefined
  }
  try {
    const body = JSON.parse(await response.text()) as {
      error?: { code?: string; details?: unknown }
    }
    return isCanvasUnreachable(body.error?.details)
      ? authorizationError(403, body.error)
      : undefined
  } catch {
    return undefined
  }
}
