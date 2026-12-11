import * as z from 'zod'
import { defineOperation } from '../defineOperation'

export const ACTIVITY_LIST_MAX_LIMIT = 500

export const activityListOperation = defineOperation({
  id: 'activity.list',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'List recent agent-terminal calls this Worker allowed or refused, newest first',
  input: z.strictObject({
    limit: z
      .number()
      .int()
      .min(1)
      .max(ACTIVITY_LIST_MAX_LIMIT)
      .optional()
      .describe('Maximum entries to return (default 50)'),
    nodeId: z.string().min(1).optional().describe('Only calls made by this canvas node'),
    operationId: z.string().min(1).optional().describe('Only calls to this operation'),
    decision: z.enum(['allowed', 'denied']).optional().describe('Only allowed or refused calls'),
    since: z.iso
      .datetime({ offset: true })
      .optional()
      .describe('Only calls at or after this ISO time'),
  }),
  errors: [],
})

export const activityOperations = [activityListOperation] as const
