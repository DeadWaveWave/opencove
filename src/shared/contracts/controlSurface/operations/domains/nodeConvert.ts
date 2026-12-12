import * as z from 'zod'
import { NODE_CONVERSION_TARGETS } from '../../../dto/nodeConvert'
import { defineOperation } from '../defineOperation'

export const nodeConvertInput = z.strictObject({
  nodeId: z.string().trim().min(1).max(256).describe('The note to convert'),
  to: z.enum(NODE_CONVERSION_TARGETS).describe('The kind the node becomes; only "task" today'),
  priority: z
    .enum(['low', 'medium', 'high', 'urgent'])
    .optional()
    .describe('Task priority; defaults to medium, as in the GUI'),
  status: z
    .enum(['todo', 'doing', 'ai_done', 'done'])
    .optional()
    .describe('Task status; defaults to todo, as in the GUI'),
  title: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe("The task's title; defaults to the note's own title if it was named, else its text"),
  dryRun: z.boolean().optional().describe('Report the converted node without writing'),
})

export const nodeConvertOperation = defineOperation({
  id: 'node.convert',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Convert a note into a task in place, keeping its ID and position',
  input: nodeConvertInput,
  errors: [
    'node.not_found',
    'common.invalid_input',
    'common.forbidden',
    'persistence.unavailable',
    'persistence.invalid_state',
    'persistence.io_failed',
  ],
})
