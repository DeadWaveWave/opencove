import { defineCommand } from '../core/command'
import { stringOption } from './nodes'
import { declaredOutput } from './declaredOutput'
import { quotedText } from '../core/visibleText'

/** Conversions the GUI offers: a note becomes a task. */
const SUPPORTED = ['task'] as const

/** `would convert note into task "Docs"`: the result's node is already the converted one. */
function convertClause(value: unknown): string | undefined {
  const result = value as {
    changed?: unknown
    from?: unknown
    node?: { kind?: unknown; title?: unknown }
  }
  if (result?.changed !== true || typeof result.from !== 'string' || !result.node) {
    return undefined
  }
  const title = typeof result.node.title === 'string' ? ` ${quotedText(result.node.title)}` : ''
  return `would convert ${result.from} into ${String(result.node.kind)}${title}`
}

export const nodeConvertCommand = defineCommand({
  path: ['node', 'convert'],
  summary: 'Turn a note into a task, as the GUI does',
  description:
    "In place, like Convert to Task: same ID, Space and position. The note text becomes the requirement; the title is --title, else the note's title, else its first 24 characters. An empty note is refused. Already a task: changed: false, but a different --priority, --status or --title is refused (use node update).",
  examples: [
    'opencove node convert Idea --kind task',
    'opencove node convert node-123 --kind task --title "Dark mode" --priority high --dry-run',
  ],
  connect: true,
  operation: 'node.convert',
  requireOperationDiscovery: true,
  dryRunClause: convertClause,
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
      'pushed',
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
      description: 'Kind to become: task (the default and only choice)',
    },
    title: { type: 'string', valueName: 'text', description: 'Task title' },
    priority: stringOption('Priority'),
    status: stringOption('Status'),
    'dry-run': { type: 'boolean', description: 'Report what would change without writing' },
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
