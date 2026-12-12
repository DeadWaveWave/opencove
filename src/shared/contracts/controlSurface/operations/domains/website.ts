import * as z from 'zod'
import type {
  WebsiteControlInput,
  WebsiteLiveViewAckInput,
  WebsiteNavigateInput,
} from '../../../dto'
import { defineOperation } from '../defineOperation'

const nodeId = z.string().trim().min(1).max(256).describe('Website node ID')

const websiteNavigateInput = z.strictObject({
  nodeId,
  url: z.string().trim().min(1).max(8192).describe('Address to open; a bare host gets https://'),
})

const websiteControlInput = z.strictObject({
  nodeId,
  action: z
    .enum(['reload', 'back', 'forward', 'stop'])
    .describe('What each connected window does to its live page'),
})

const websiteLiveViewErrors = [
  'node.not_found',
  'node.unsupported_operation',
  'persistence.unavailable',
  'persistence.invalid_state',
  'persistence.io_failed',
] as const

export const websiteNavigateOperation = defineOperation({
  id: 'website.navigate',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: "Set a website node's address and open it in every window showing the node",
  input: websiteNavigateInput,
  normalize: (wire): WebsiteNavigateInput => ({ nodeId: wire.nodeId, url: wire.url }),
  errors: [...websiteLiveViewErrors, 'common.invalid_input', 'common.unavailable'],
})

export const websiteControlOperation = defineOperation({
  id: 'website.control',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: "Reload, go back, go forward or stop a website node's live page",
  input: websiteControlInput,
  normalize: (wire): WebsiteControlInput => ({ nodeId: wire.nodeId, action: wire.action }),
  errors: [...websiteLiveViewErrors, 'website.no_live_view', 'common.unavailable'],
})

export const websiteLiveViewAckOperation = defineOperation({
  id: 'website.liveView.ack',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Report what this window did with a website.liveView event',
  input: z.strictObject({
    requestId: z.string().trim().min(1).max(256).describe('Request ID from the event'),
    applied: z.boolean().describe('Whether this window holds a live page for the node'),
    error: z.string().max(2000).optional().describe('Why acting on the live page failed'),
    phase: z
      .enum(['received', 'acted'])
      .optional()
      .describe(
        'received: claim before acting (returns claimId); acted: report the outcome for claimId. Omitted: claim and report at once',
      ),
    claimId: z.string().trim().min(1).max(256).optional().describe('Claim ID from phase received'),
    clientId: z
      .string()
      .trim()
      .min(1)
      .max(256)
      .optional()
      .describe('Stable ID of this window, so its repeated answers count once'),
  }),
  normalize: (wire): WebsiteLiveViewAckInput => ({
    requestId: wire.requestId,
    applied: wire.applied,
    ...(wire.error === undefined ? {} : { error: wire.error }),
    ...(wire.phase === undefined ? {} : { phase: wire.phase }),
    ...(wire.claimId === undefined ? {} : { claimId: wire.claimId }),
    ...(wire.clientId === undefined ? {} : { clientId: wire.clientId }),
  }),
  errors: [],
})

export const websiteOperations = [
  websiteNavigateOperation,
  websiteControlOperation,
  websiteLiveViewAckOperation,
] as const
