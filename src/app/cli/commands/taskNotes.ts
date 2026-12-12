import { defineCommand, type CommandContext, type OptionSpec } from '../core/command'
import { taskRunCommand } from './taskRun'
import { kindGetCommand, kindUpdateCommand } from './kindVerbs'
import { nodeKindOutput } from './outputContracts'
import { declaredOutput } from './declaredOutput'
import { nodeCommands } from './nodes'
import { nodeListOutput } from './outputContracts'
import { scopeFooter } from './listScope'
import { FULL_ROWS_HELP, compactList, wantsFullRows, withSpaceNames } from './kindListRows'
import type { GetNodeResult, ListNodesResult } from '../../../shared/contracts/dto/nodeControl'

const selector = (description: string): OptionSpec => ({
  type: 'string',
  selector: 'node',
  valueName: 'selector',
  description,
})
const taskOutput = {
  ...nodeKindOutput('task', false),
  fields: [...nodeKindOutput('task', false).fields!, 'revision', 'changed'],
  projectedEnvelopeFields: ['revision', 'changed'],
}
const SESSION_READ_CONCURRENCY = 8
/** --full: each task's recorded agent sessions, which only node.get carries. */
async function withAgentSessions(ctx: CommandContext, result: ListNodesResult) {
  const nodes = [...result.nodes]
  for (let i = 0; i < nodes.length; i += SESSION_READ_CONCURRENCY) {
    await Promise.all(
      nodes.slice(i, i + SESSION_READ_CONCURRENCY).map(async (node, offset) => {
        const { node: detail } = (await ctx.invoke('node.get', {
          nodeId: node.id,
        })) as GetNodeResult
        const agentSessions = 'agentSessions' in detail.data ? detail.data.agentSessions : []
        nodes[i + offset] = { ...node, data: { ...node.data, kind: node.kind, agentSessions } }
      }),
    )
  }
  return { ...result, nodes }
}
const nodeList = nodeCommands.find(command => command.path.join(' ') === 'node list')!
/** A thin `node list` with the kind fixed; filtering, scope, limits and rendering are shared. */
const TASK_ONLY = { task: { status: true }, note: {} } as const
function kindList(kind: 'task' | 'note') {
  const {
    kind: _kind,
    'spawned-by': _spawnedBy,
    state: _state,
    title: _title,
    ...options
  } = nodeList.options!
  const isTask = 'status' in TASK_ONLY[kind]
  return defineCommand({
    ...nodeList,
    path: [kind, 'list'],
    summary: `List the ${kind}s on the canvas`,
    description: `One row per ${kind}: id, title, space, ${
      isTask
        ? 'status, priority, tags, agent (the linked agent). --full also adds data.agentSessions.'
        : 'preview (first line, at most 80 characters), chars; note get reads the text.'
    } ${FULL_ROWS_HELP}`,
    options: {
      ...options,
      ...(isTask
        ? {
            status: {
              type: 'string' as const,
              valueName: 'todo|doing|ai_done|done',
              choices: ['todo', 'doing', 'ai_done', 'done'],
              description: 'Only tasks with this status',
            },
          }
        : {}),
    },
    buildInput: args => nodeList.buildInput!({ ...args, options: { ...args.options, kind } }),
    render: {
      ...nodeListOutput,
      fields: [...nodeListOutput.fields!, 'space', ...(isTask ? ['data.agentSessions'] : [])],
      columns: isTask
        ? ['id', 'title', 'space', 'status', 'priority', 'tags', 'agent']
        : ['id', 'title', 'space', 'preview', 'chars'],
      tableFooter: (value: unknown, count: number) => scopeFooter(value, count, kind),
      tableFields: {
        status: ['data.status'],
        priority: ['data.priority'],
        tags: ['data.tags'],
        agent: ['data.linkedAgentNodeId'],
        preview: ['data.preview'],
        chars: ['data.chars'],
      },
      examples: [
        `opencove ${kind} list --fields id,title,space`,
        `{"nodes":[{"id":"node-123","title":"Review","space":"Main"}]}`,
      ],
    },
    // Task status is the task --state vocabulary: node list filters it in and out of scope alike.
    async execute(ctx) {
      const listed = (await nodeList.execute!({
        ...ctx,
        options: { ...ctx.options, state: ctx.options.status },
      })) as ListNodesResult
      const full =
        isTask && ctx.options.full === true ? await withAgentSessions(ctx, listed) : listed
      const rows = await withSpaceNames(ctx, full, full.nodes)
      return wantsFullRows(ctx.options)
        ? { ...full, nodes: rows }
        : compactList(kind, 'nodes', full, rows)
    },
    examples: isTask
      ? [
          'opencove task list',
          'opencove task list --status todo',
          'opencove task list --fields id,title,status',
          'opencove task list -o table',
        ]
      : [
          'opencove note list',
          'opencove note list --project @self',
          'opencove note list --fields id,title',
          'opencove note list -o table',
        ],
  })
}
export const taskNoteCommands = [
  kindList('task'),
  kindList('note'),
  kindGetCommand('task', {
    summary: 'Read one task with its requirement and status',
    description: 'node get for one task.',
    examples: [
      'opencove task get "Fix login"',
      'opencove task get node-123 --fields node.data.status',
    ],
  }),
  kindGetCommand('note', {
    summary: "Read one note's full text",
    description: 'node get for one note; the text is node.data.text.',
    examples: ['opencove note get Progress', 'opencove note get node-123 --fields node.data.text'],
  }),
  kindUpdateCommand('task', {
    summary: "Change a task's title, requirement, status, priority or tags",
    description: 'node update for one task; ai_done means ready for review.',
    examples: [
      'opencove task update "Fix login" --status doing --priority high',
      'opencove task update node-123 --requirement-file ./spec.md',
    ],
  }),
  kindUpdateCommand('task', {
    path: ['task', 'done'],
    fixed: { status: 'done' },
    summary: 'Mark a task done, as its status steps in the app do',
    description: 'task update --status done: sets the status only; a linked agent keeps running.',
    examples: ['opencove task done "Fix login"', 'opencove task done node-123 --dry-run'],
  }),
  kindUpdateCommand('note', {
    summary: "Replace a note's text or title",
    description: 'node update for one note; note append adds text instead.',
    examples: [
      'opencove note update Progress --text "Build green"',
      'opencove note update node-123 --text-file ./notes.md',
    ],
  }),
  taskRunCommand,
  defineCommand({
    path: ['task', 'claim'],
    summary: 'Claim a task for an existing agent; starts nothing',
    description:
      'The agent is yours unless --agent names one your tree started (a person must pass --agent). Task and agent share a Space. A held task must be released first.',
    connect: true,
    operation: 'task.claim',
    requireOperationDiscovery: true,
    options: {
      task: { ...selector('Task to claim'), required: true },
      agent: selector('Agent that takes the task (default: yours)'),
    },
    buildInput: ({ options: o }) => ({
      taskNodeId: o.task,
      ...(o.agent !== undefined ? { agentNodeId: o.agent } : {}),
    }),
    render: taskOutput,
    examples: [
      'opencove task claim --task "Fix login"',
      'opencove task claim --task node-123 --agent Reviewer',
    ],
  }),
  defineCommand({
    path: ['task', 'release'],
    summary: 'Release a task without stopping its agent',
    description:
      'The holder, an agent that started it, or a person may release it. Use ai_done when the work is ready for review, done when finished.',
    connect: true,
    operation: 'task.release',
    requireOperationDiscovery: true,
    options: {
      task: { ...selector('Task to release'), required: true },
      status: {
        type: 'string',
        valueName: 'todo|ai_done|done',
        choices: ['todo', 'ai_done', 'done'],
        description: 'Status after release (default: todo)',
      },
    },
    buildInput: ({ options: o }) => ({
      taskNodeId: o.task,
      ...(o.status !== undefined ? { status: o.status } : {}),
    }),
    render: taskOutput,
    examples: ['opencove task release --task "Fix login" --status ai_done'],
  }),
  defineCommand({
    path: ['note', 'append'],
    summary: 'Append text to a shared note',
    description:
      'Keeps whitespace and separates entries with a blank line; at most 64 KiB per append and 1 MiB per note. Repeating an uncertain append may duplicate text: read the note first.',
    connect: true,
    operation: 'note.append',
    requireOperationDiscovery: true,
    options: {
      node: { ...selector('Note to append to'), required: true },
      text: {
        type: 'string',
        valueName: 'text',
        required: true,
        fileVariant: true,
        description: 'Text to append, as written',
      },
    },
    buildInput: ({ options: o }) => ({ nodeId: o.node, text: o.text }),
    async execute(ctx) {
      const result = (await ctx.invoke('note.append', ctx.input)) as { appendedBytes: number }
      return { changed: result.appendedBytes > 0, ...result }
    },
    render: declaredOutput(['revision', 'changed', 'nodeId', 'appendedBytes', 'totalBytes'], {
      revision: 2,
    }),
    examples: [
      'opencove note append Progress "Review complete"',
      'opencove note append --node Progress --text-file ./result.txt',
    ],
  }),
]
