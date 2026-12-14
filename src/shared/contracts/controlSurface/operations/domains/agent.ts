import { invalidPromptField } from '../../../../errors/promptValidation'
import * as z from 'zod'
import { agentRunStateSchema } from '../../../dto/agentRunStateSchema'
import { normalizeListSessionsPayload } from '../agentCatalogNormalize'
import { defineOperation } from '../defineOperation'
export const agentListSessionsOperation = defineOperation({
  input: z.union([
    z.looseObject({
      provider: z.string().describe('Agent provider id'),
      cwd: z.string().describe('Approved absolute workspace path'),
      limit: z.number().nullish().describe('Positive result limit, capped at 100'),
    }),
    z.array(z.unknown()),
  ]),
  normalize: normalizeListSessionsPayload,
  compat: 'control-surface-legacy-validation',
  legacyNormalize: normalizeListSessionsPayload,
  errors: [],
  id: 'agent.listSessions',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'List saved agent conversations in an approved working directory',
})
const id = z.string().trim().min(1)
export const agentGetOperation = defineOperation({
  id: 'agent.get',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'Get the current agent run state',
  errors: [],
  input: z.union([z.strictObject({ nodeId: id }), z.strictObject({ sessionId: id })]),
})
export const agentListOperation = defineOperation({
  id: 'agent.list',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'List live agent run states with a subscription watermark',
  errors: ['persistence.unavailable'],
  input: z.strictObject({
    projectId: id.optional(),
    spaceId: id.optional(),
    spawnedByNodeId: id.optional(),
    state: agentRunStateSchema.optional(),
  }),
})
const turnId = id.describe('OpenCove turn identifier returned by agent.prompt')
const promptId = id.describe('Provider prompt identifier reported by Claude hooks')
const nodeId = id.describe(
  'Canvas node owning the turn; exact turn lookup also includes archived incarnations',
)
const sessionId = id.describe(
  'Original agent session; exact turn lookup also includes archived incarnations',
)
export const agentFinalMessageOperation = defineOperation({
  id: 'agent.finalMessage',
  kind: 'query',
  scope: 'interact',
  availability: 'always',
  summary: 'Read a retained message from an observed local Claude turn end',
  errors: ['agent.final_message_unavailable', 'node.not_found'],
  input: z.union([
    z.strictObject({ nodeId }),
    z.strictObject({ sessionId }),
    z.strictObject({ nodeId, turnId }),
    z.strictObject({ sessionId, turnId }),
    z.strictObject({ nodeId, promptId }),
    z.strictObject({ sessionId, promptId }),
  ]),
})
export const agentHistoryClearOperation = defineOperation({
  id: 'agent.history.clear',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Delete stored OpenCove replies for a node from archive and memory',
  errors: ['common.unavailable'],
  input: z.strictObject({
    nodeId: id.describe(
      'Canvas node whose stored ended-turn replies will be deleted across all retained incarnations',
    ),
  }),
})
export const agentPromptOperation = defineOperation({
  id: 'agent.prompt',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Prompt an agent window OpenCove launched (Claude Code or Codex)',
  errors: [
    'agent.blocked',
    'agent.busy',
    'agent.delivery_unsettled',
    'agent.state_unknown',
    'agent.not_running',
    'agent.prompt_unsupported',
    'agent.prompt_interrupted',
    'agent.prompt_stalled',
    'agent.prompt_timeout',
  ],
  input: z.strictObject({
    nodeId: z.string().optional().describe('Canvas agent node ID or selector; exactly one locator'),
    sessionId: z.string().optional().describe('Live local agent session ID; exactly one locator'),
    whenBusy: z.enum(['steer', 'refuse']).optional(),
    expectTurnId: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe(
        'Steer only into this exact active OpenCove turn; idle or a different turn refuses before input',
      ),
    deliveryId: z.uuid().optional(),
    text: z
      .string()
      .describe(
        'Valid Unicode, 1..32768 UTF-8 bytes; TAB/newlines allowed, other controls refused',
      ),
    timeoutMs: z
      .number()
      .optional()
      .describe('Whole delivery deadline in milliseconds; default 15000, maximum 60000'),
  }),
  normalize: input => {
    if (
      (input.nodeId === undefined) === (input.sessionId === undefined) ||
      (input.nodeId !== undefined && !input.nodeId.trim()) ||
      (input.sessionId !== undefined && !input.sessionId.trim())
    ) {
      invalidPromptField(
        'nodeId/sessionId',
        'Specify exactly one nonempty nodeId or sessionId. Nothing was sent.',
        'Use nodeId for a canvas agent or sessionId for a live local session.',
      )
    }
    if (
      input.timeoutMs !== undefined &&
      (!Number.isInteger(input.timeoutMs) || input.timeoutMs < 1 || input.timeoutMs > 60000)
    ) {
      invalidPromptField(
        'timeoutMs',
        'The delivery timeout must be a whole number of milliseconds from 1ms to 60s.',
        'For example, use --timeout 15s or --timeout 15000ms.',
      )
    }
    return {
      ...input,
      nodeId: input.nodeId?.trim(),
      sessionId: input.sessionId?.trim(),
      timeoutMs: input.timeoutMs ?? 15000,
    }
  },
})
export const agentDeliveryGetOperation = defineOperation({
  id: 'agent.delivery.get',
  kind: 'query',
  scope: 'interact',
  availability: 'always',
  summary: 'Look up a volatile delivery without resending input',
  errors: [],
  input: z.strictObject({ deliveryId: id }),
})
export const agentReloadOperation = defineOperation({
  id: 'agent.reload',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Ask the window showing an agent to reload its session (Reload session)',
  errors: [
    'node.not_found',
    'node.unsupported_operation',
    'persistence.unavailable',
    'common.unavailable',
  ],
  input: z.strictObject({
    nodeId: id.describe('Canvas agent node ID'),
    includingSelf: z
      .boolean()
      .optional()
      .describe("Allow a session grant to reload its own agent, which ends the caller's turn"),
    timeoutMs: z
      .number()
      .int()
      .min(1000)
      .max(60000)
      .optional()
      .describe("How long to wait for the window's reload outcome (default 30000, at most 60000)"),
  }),
})
export const agentReloadClaimOperation = defineOperation({
  id: 'agent.reload.claim',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Claim a pending agent reload request; exactly one window is granted each request',
  errors: [],
  input: z.strictObject({
    requestId: id.describe('Request ID from the agent.reload_requested event'),
    decline: z
      .boolean()
      .optional()
      .describe('This window does not show the agent; lets the Worker stop waiting for it'),
  }),
})
export const agentReloadCompleteOperation = defineOperation({
  id: 'agent.reload.complete',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Report the outcome of a claimed agent reload request',
  errors: [],
  input: z.strictObject({
    requestId: id.describe('Request ID from the agent.reload_requested event'),
    claimId: id.describe('Claim ID returned by agent.reload.claim'),
    ok: z.boolean().describe('Whether the reload started a new session'),
    message: z.string().max(2000).optional().describe('Why the reload failed'),
  }),
})
export const agentOperations = [
  agentHistoryClearOperation,
  agentDeliveryGetOperation,
  agentPromptOperation,
  agentFinalMessageOperation,
  agentListSessionsOperation,
  agentGetOperation,
  agentListOperation,
  agentReloadOperation,
  agentReloadClaimOperation,
  agentReloadCompleteOperation,
] as const
