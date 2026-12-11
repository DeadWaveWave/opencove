import { defineCommand } from '../core/command'
import { declaredOutput } from './declaredOutput'

const ACTIVITY_FIELDS = [
  'at',
  'operationId',
  'class',
  'decision',
  'outcome',
  'reason',
  'level',
  'nodeId',
  'sessionId',
  'projectId',
  'target',
]
const SERVER_MAX = 500

export const activityListCommand = defineCommand({
  path: ['activity', 'list'],
  connect: true,
  requireOperationDiscovery: true,
  operation: 'activity.list',
  summary: 'List what agent terminals changed or were refused on this Worker',
  description:
    'Lists, newest first, the calls OpenCove terminals made that changed something and every refused call: operation, class, decision, caller node and session, and the ids it named. Reads, prompt text, file contents and setting values are never recorded. About 2 MB is kept, oldest first out. A visibility aid that any program running as your user could edit, not a tamper-proof audit log.',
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
  },
  buildInput: ({ options: o }) => {
    const limit =
      typeof o.limit === 'number' && o.limit > 0 ? Math.min(o.limit, SERVER_MAX) : SERVER_MAX
    return {
      limit,
      ...(typeof o.node === 'string' ? { nodeId: o.node } : {}),
      ...(typeof o.operation === 'string' ? { operationId: o.operation } : {}),
      ...(typeof o.decision === 'string' ? { decision: o.decision } : {}),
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
    columns: ['at', 'operationId', 'class', 'decision', 'nodeId'],
  },
  examples: [
    'opencove activity list -o table',
    'opencove activity list --decision denied --fields at,operationId,nodeId,reason',
    'opencove activity list --node "Lead" --limit 10',
  ],
})
