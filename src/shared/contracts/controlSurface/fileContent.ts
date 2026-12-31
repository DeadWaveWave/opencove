import type { ReadFileBytesResult } from '../dto/filesystem'
import type { ControlSurfaceInvokeResult } from './result'
import { FILE_CONTENT_CLIENT_FEATURES, type ControlSurfaceClientFeatures } from './clientFeatures'

/**
 * The operations whose result holds raw bytes, always as `{ bytes }`. JSON has no bytes, so a
 * transport encodes the results of these operations and of no other: `registerOperation` refuses,
 * by type, a handler whose result holds bytes when its operation is not listed here.
 */
export const FILE_BYTES_OPERATIONS = [
  'filesystem.readFileBytes',
  'filesystem.readFileBytesInMount',
] as const
export type FileBytesOperationId = (typeof FILE_BYTES_OPERATIONS)[number]

/**
 * A larger file is refused before it is read. Base64 of about 400 MB is the longest text V8 can hold,
 * and every program on the way holds the file once more.
 */
export const MAX_FILE_BYTES_IN_ANSWER = 256 * 1024 * 1024

export const isFileBytesOperation = (id: string): id is FileBytesOperationId =>
  (FILE_BYTES_OPERATIONS as readonly string[]).includes(id)

const FILE_TEXT_OPERATIONS: readonly string[] = [
  'filesystem.readFileText',
  'filesystem.readFileTextInMount',
]

/**
 * Whether the size of the answer is the size of a file. A client's time limit for it counts from the
 * last data that arrived, not from the request: the size decides how long the whole answer takes.
 */
export const readsFileContent = (id: string): boolean =>
  isFileBytesOperation(id) || FILE_TEXT_OPERATIONS.includes(id)

/** The request as a client sends it that reads the answer with `decodeFileBytes`. */
export function askForFileContent<
  Request extends { id: string; clientFeatures?: ControlSurfaceClientFeatures },
>(request: Request): Request {
  return readsFileContent(request.id)
    ? { ...request, clientFeatures: { ...request.clientFeatures, ...FILE_CONTENT_CLIENT_FEATURES } }
    : request
}

/** The text of a response; `onData` is called for each piece of it. */
export async function readResponseText(response: Response, onData: () => void): Promise<string> {
  const reader = response.body?.getReader()
  const decoder = new TextDecoder()
  let text = ''
  for (;;) {
    // The pieces of one body arrive one after the other.
    // eslint-disable-next-line no-await-in-loop
    const piece = await reader?.read()
    if (!piece || piece.done) {
      return text + decoder.decode()
    }
    onData()
    text += decoder.decode(piece.value, { stream: true })
  }
}

/** The bytes in the result of this operation, as its handler returned them. */
export function fileBytesOf(
  id: string,
  result: ControlSurfaceInvokeResult<unknown>,
): Uint8Array | undefined {
  if (!result.ok || !isFileBytesOperation(id)) {
    return undefined
  }
  const bytes = (result.value as Partial<ReadFileBytesResult> | undefined)?.bytes
  return bytes instanceof Uint8Array ? bytes : undefined
}

/** `{ bytes: { base64 } }` as it crossed the line becomes `{ bytes: Uint8Array }` again. */
export function decodeFileBytes<Result extends ControlSurfaceInvokeResult<unknown>>(
  id: string,
  result: Result,
): Result {
  if (!result.ok || !isFileBytesOperation(id)) {
    return result
  }
  const base64 = (result.value as { bytes?: { base64?: unknown } } | undefined)?.bytes?.base64
  return typeof base64 === 'string'
    ? { ...result, value: { ...(result.value as object), bytes: bytesFromBase64(base64) } }
    : result
}

function bytesFromBase64(text: string): Uint8Array {
  // Built in from Chromium 140 and Node 25; the browser of a web client can be older.
  const native = (Uint8Array as { fromBase64?: (text: string) => Uint8Array }).fromBase64
  if (native) {
    return native.call(Uint8Array, text)
  }
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}
