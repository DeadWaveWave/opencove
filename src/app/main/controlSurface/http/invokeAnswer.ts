import { randomUUID } from 'node:crypto'
import type { ServerResponse } from 'node:http'
import { pipeline } from 'node:stream/promises'
import { fileBytesOf } from '../../../../shared/contracts/controlSurface/fileContent'
import type {
  ControlSurfaceInvokeRequest,
  ControlSurfaceInvokeResult,
} from '../../../../shared/contracts/controlSurface'
import { beginJson, sendJson } from './httpJson'

/** A multiple of 3: base64 of the slices, joined, is base64 of the file. */
const SLICE_BYTES = 3 * 256 * 1024

/**
 * The JSON of a result with the bytes as base64. It leaves in slices: the whole text would hold the
 * file twice more in memory and keep every terminal of this Worker waiting while it is made.
 */
function* base64Answer(
  result: ControlSurfaceInvokeResult<unknown> & { ok: true },
  bytes: Uint8Array,
): Generator<string> {
  const place = randomUUID()
  const [head, tail] = JSON.stringify({
    ...result,
    value: { ...(result.value as object), bytes: { base64: place } },
  }).split(place)
  yield head
  for (let start = 0; start < bytes.byteLength; start += SLICE_BYTES) {
    const length = Math.min(SLICE_BYTES, bytes.byteLength - start)
    yield Buffer.from(bytes.buffer, bytes.byteOffset + start, length).toString('base64')
  }
  yield `${tail}\n`
}

const PROGRESS_INTERVAL_MS = 1_000

/** What a handler calls while the content it was asked for arrives from another Worker. */
export function answerProgress(
  res: ServerResponse,
  request: ControlSurfaceInvokeRequest,
): (() => void) | undefined {
  // @compat file-content-without-feature
  if (!request.clientFeatures?.fileContentV1) {
    return undefined
  }
  let reportedAt = performance.now()
  return () => {
    const now = performance.now()
    if (now - reportedAt >= PROGRESS_INTERVAL_MS && !res.destroyed && !res.writableEnded) {
      reportedAt = now
      beginJson(res, 200)
      res.write(' ')
    }
  }
}

/** Writes the result of an invoke request, in the form its caller can read. */
export async function sendInvokeResult(
  res: ServerResponse,
  request: ControlSurfaceInvokeRequest,
  result: ControlSurfaceInvokeResult<unknown>,
): Promise<void> {
  const bytes = fileBytesOf(request.id, result)
  if (!bytes || !result.ok) {
    sendJson(res, 200, result)
    return
  }
  // @compat file-content-without-feature
  if (!request.clientFeatures?.fileContentV1) {
    // The caller did not ask for base64: JSON writes the bytes as `{"0":137,"1":80,…}`.
    sendJson(res, 200, result)
    return
  }
  beginJson(res, 200)
  // Rejects when the caller leaves before the end: nobody is left to tell.
  await pipeline(base64Answer(result, bytes), res).catch(() => undefined)
}
