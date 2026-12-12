import { defineCommand } from '../core/command'
import { stringOption } from './nodes'
import { declaredOutput } from './declaredOutput'

/** Conversions the GUI offers: a note becomes a task. */
const SUPPORTED = ['task'] as const

export const nodeConvertCommand = defineCommand({
  path: ['node', 'convert'],
  summary: 'Turn a note into a task, as the GUI does',
  description:
    'Converts in place, like "Convert to Task" in the GUI: same ID, Space and position; the trimmed note text becomes the requirement; the title is --title, else the title of a named note, else the first 24 characters of the text. Only note → task; an empty note is refused. Already a task: changed is false; a different --priority, --status or --title is refused (use node update).',
  examples: [
    'opencove node convert --node "Idea" --kind task',
    'opencove node convert --node node-123 --kind task --title "Dark mode" --priority high',
  ],
  connect: true,
  operation: 'node.convert',
  requireOperationDiscovery: true,
  render: declaredOutput(
    [
      'changed',
      'dryRun',
      'revision',
      'from',
      'node',
      'node.id',
      'node.kind',
      'node.title',
      'node.spaceId',
      'node.frame',
      'node.data',
      'warnings',
    ],
    { changed: true, revision: 9, from: 'note', node: { id: 'node-123', kind: 'task' } },
  ),
  options: {
    node: { type: 'string', valueName: 'selector', required: true, description: 'The note' },
    kind: {
      type: 'string',
      valueName: 'kind',
      choices: SUPPORTED,
      description: 'Kind to become; task, the default and only choice',
    },
    title: { type: 'string', valueName: 'text', description: 'Task title' },
    priority: stringOption('Priority'),
    status: stringOption('Status'),
    'dry-run': { type: 'boolean', description: 'Report the converted node without writing' },
  },
  buildInput: ({ options: o }) => ({
    nodeId: o.node,
    to: o.kind ?? 'task',
    ...(o.title !== undefined ? { title: o.title } : {}),
    ...(o.priority !== undefined ? { priority: o.priority } : {}),
    ...(o.status !== undefined ? { status: o.status } : {}),
    ...(o['dry-run'] ? { dryRun: true } : {}),
  }),
})
