import {
  FILE_BYTES_OPERATIONS,
  isFileBytesOperation,
} from '../../../shared/contracts/controlSurface/fileContent'
import { getControlSurfaceOperation } from '../../../shared/contracts/controlSurface/operations'
import type { ReadFileBytesResult } from '../../../shared/contracts/dto'
import { defineCommand, type OperationId } from '../core/command'
import { usage } from '../core/errors'
import { refuseTooLongByKey } from './fileBytesByKey'

/** Any registered operation by its ID, with the input as it is given. */
export const apiCallCommand = defineCommand({
  path: ['api', 'call'],
  rawQueryFields: true,
  serverValidation: true,
  summary: 'Invoke a registered operation',
  description:
    'The input is sent as-is: use full IDs; @self, names and ID prefixes work only in dedicated commands (node get --node "@self" --fields id resolves one).',
  connect: true,
  positionals: [{ name: 'operation-id', required: true }],
  options: {
    input: {
      type: 'json',
      description: 'Pass the operation input as JSON',
      valueName: 'json',
      fileVariant: true,
    },
    bytes: {
      type: 'string',
      choices: ['base64'],
      valueName: 'base64',
      description: 'Print file bytes as base64',
    },
  },
  validateBeforeConnect({ positionals, options }) {
    const [id] = positionals
    if (
      options.bytes !== undefined &&
      getControlSurfaceOperation(id) &&
      !isFileBytesOperation(id)
    ) {
      usage(
        `--bytes is for the operations that read the bytes of a file: ${FILE_BYTES_OPERATIONS.join(', ')}.`,
      )
    }
  },
  buildInput: ({ options: o }) => o.input ?? null,
  async execute(ctx) {
    const { positionals, options, input, invoke, io } = ctx
    const id = positionals[0] as OperationId
    const result = await invoke(id, input)
    if (!isFileBytesOperation(id)) {
      return result
    }
    if (options.bytes === 'base64') {
      return withBase64Bytes(result as ReadFileBytesResult)
    }
    // @compat api-call-bytes-by-key
    if ((result as ReadFileBytesResult).bytes instanceof Uint8Array) {
      refuseTooLongByKey(ctx, result as ReadFileBytesResult)
    }
    io.stderr.write('This form will change to base64. Use --bytes base64.\n')
    return result
  },
})

/** A Worker from before `fileContentV1` answers with one key per byte, which JSON keeps in order. */
function withBase64Bytes(result: ReadFileBytesResult) {
  const bytes =
    result.bytes instanceof Uint8Array ? result.bytes : Uint8Array.from(Object.values(result.bytes))
  const base64 = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
  return { ...result, bytes: { base64 } }
}
