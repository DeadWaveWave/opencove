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
const NAME_KEYS = ['title', 'name', 'names'] as const
const ID_KEYS = ['nodeId', 'nodeIds', 'spaceId', 'pluginId', 'projectId', 'sessionId'] as const
const SOURCE_KEYS = ['key', 'keys', 'repository', 'directory'] as const

/** The TARGET cell: what was touched by name (node title, Space name), else a short id. */
function activityTargetLabel(target: unknown): string {
  if (!target || typeof target !== 'object') {
    return ''
  }
  const record = target as Record<string, unknown>
  const text = (value: unknown, shorten: boolean) => {
    const items = (Array.isArray(value) ? value : [value]).filter(
      (item): item is string => typeof item === 'string' && item !== '',
    )
    return items.map(item => (shorten ? item.slice(0, 8) : item)).join(', ')
  }
  for (const [keys, shorten] of [
    [NAME_KEYS, false],
    [ID_KEYS, true],
    [SOURCE_KEYS, false],
  ] as const) {
    for (const key of keys) {
      const label = text(record[key], shorten)
      if (label) {
        return label
      }
    }
  }
  return ''
}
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
  summary: 'List what agent terminals changed or were refused through OpenCove',
  description:
    'Newest first: every write a terminal made through OpenCove and every refused call, with the caller node and what it named. What the person does in the app is not recorded, nor are reads, prompt text, file contents or setting values. An agent terminal sees only its own project; about 2 MB is kept. A visibility aid, not a tamper-proof audit log.',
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
    columns: ['at', 'operationId', 'class', 'decision', 'outcome', 'nodeId', 'target'],
    tableCell: (column, row) => {
      const entry = row as { target?: unknown; dryRun?: boolean } | null
      // A dry run wrote nothing: its outcome is not an ordinary write's.
      return column === 'target'
        ? activityTargetLabel(entry?.target)
        : column === 'outcome' && entry?.dryRun
          ? 'dry run'
          : undefined
    },
  },
  examples: [
    'opencove activity list',
    'opencove activity list --decision denied',
    'opencove activity list --node Lead --since 2h --fields at,operationId,reason',
    'opencove activity list -o table',
  ],
})
