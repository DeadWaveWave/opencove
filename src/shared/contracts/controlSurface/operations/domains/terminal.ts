import * as z from 'zod'
import { defineOperation } from '../defineOperation'
import { createAppError } from '../../../../errors/appError'

/** The same bound as session.writeNode: one paste-sized chunk of terminal input. */
export const TERMINAL_SEND_MAX_BYTES = 32 * 1024

export const terminalSendOperation = defineOperation({
  id: 'terminal.send',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: "Type input into a plain terminal created by the caller's creation tree",
  input: z.strictObject({
    nodeId: z.string().trim().min(1).describe('Full terminal node identifier'),
    data: z
      .string()
      .min(1)
      .describe('Exact bytes to type, including any carriage return; at most 32 KiB as UTF-8'),
  }),
  normalize: input => {
    if (new TextEncoder().encode(input.data).byteLength > TERMINAL_SEND_MAX_BYTES) {
      throw createAppError('common.invalid_input', {
        debugMessage: 'terminal.send data is limited to 32 KiB.',
      })
    }
    return input
  },
  errors: ['node.not_found', 'node.unsupported_operation', 'session.not_found'],
})

export const terminalOperations = [terminalSendOperation] as const
