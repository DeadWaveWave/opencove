import { defineCommand } from '../core/command'
import { usage } from '../core/errors'
import { declaredOutput } from './declaredOutput'

const ACTIVITY_FIELDS = [
  'at',
  'operationId',
  'class',
  'decision',
  'outcome',
  'reason',
  'level',
  'dryRun',
  'nodeId',
  'sessionId',
  'projectId',
  'target',
]
const SERVER_MAX = 500
const UNIT_MS: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }

/** `--since 90m`, `2h`, `1d` (before now) or an ISO time, as the ISO time the Worker filters on. */
function sinceTime(value: string): string {
  const duration = /^(\d+)(s|m|h|d)$/.exec(value.trim())
  const time = duration
    ? Date.now() - Number(duration[1]) * UNIT_MS[duration[2]]
    : /^\d{4}-\d{2}-\d{2}/.test(value)
      ? Date.parse(value)
      : Number.NaN
  if (!Number.isFinite(time)) {
    usage(
      `--since takes a duration such as 30m, 2h or 1d, or an ISO time such as 2026-01-02T09:00:00Z; got ${JSON.stringify(value)}. Nothing was changed.`,
    )
  }
  return new Date(time).toISOString()
}

export const activityListCommand = defineCommand({
  path: ['activity', 'list'],
  connect: true,
  requireOperationDiscovery: true,
  operation: 'activity.list',
  summary: 'List what agent terminals changed or were refused on this Worker',
  description:
    'Lists, newest first, the calls OpenCove terminals made that changed something and every refused call: operation, class, decision, caller node and session, and the ids it named. A call made with --dry-run is recorded with dryRun: true (marked preview in the table): nothing was written. Setting keys, plugin sources and the names of what a write touched are recorded; reads, prompt text, file contents and setting values never are. An agent terminal sees only calls made from its own project. About 2 MB is kept, oldest first out. A visibility aid that any program running as your user could edit, not a tamper-proof audit log.',
  options: {
    node: {
      type: 'string',
      valueName: 'selector',
      description: 'Only calls made by this node',
      defaultSelf: false,
      acceptClosedNodeIds: true,
    },
    operation: { type: 'string', valueName: 'id', description: 'Only calls to this operation' },
    decision: {
      type: 'string',
      choices: ['allowed', 'denied'],
      valueName: 'allowed|denied',
      description: 'Only allowed or refused calls',
    },
    since: {
      type: 'string',
      valueName: 'when',
      description: 'Only calls since then: 30m, 2h, 1d or an ISO time',
    },
  },
  validateBeforeConnect: ({ options: o }) => {
    if (typeof o.since === 'string') {
      sinceTime(o.since)
    }
  },
  buildInput: ({ options: o }) => {
    const limit =
      typeof o.limit === 'number' && o.limit > 0 ? Math.min(o.limit, SERVER_MAX) : SERVER_MAX
    return {
      limit,
      ...(typeof o.node === 'string' ? { nodeId: o.node } : {}),
      ...(typeof o.operation === 'string' ? { operationId: o.operation } : {}),
      ...(typeof o.decision === 'string' ? { decision: o.decision } : {}),
      ...(typeof o.since === 'string' ? { since: sinceTime(o.since) } : {}),
    }
  },
  render: {
    ...declaredOutput(
      ACTIVITY_FIELDS,
      {
        entries: [
          {
            at: '2026-01-01T00:00:00.000Z',
            operationId: 'plugin.install',
            class: 'configure',
            decision: 'denied',
            reason: 'operation_denied',
            nodeId: 'node-123',
          },
        ],
      },
      { listKey: 'entries' },
    ),
    defaultLimit: 50,
    columns: ['at', 'operationId', 'class', 'decision', 'preview', 'nodeId'],
    tableFields: { preview: ['dryRun'] },
  },
  examples: [
    'opencove activity list -o table',
    'opencove activity list --decision denied --fields at,operationId,nodeId,reason',
    'opencove activity list --node "Lead" --since 2h',
  ],
})
