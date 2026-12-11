import { defineCommand, type CommandContext, type OptionSpec } from '../core/command'
import { taskRunCommand } from './taskRun'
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
    description: `Lists ${kind} nodes, one compact row each: id, title, space (name), ${
      isTask
        ? 'status, priority, tags and agent (the linked agent node) when set. --status keeps one status; --full adds data.agentSessions.'
        : 'preview (first line, at most 80 characters) and chars. Read the text with node get.'
    } ${FULL_ROWS_HELP}`,
    options: {
      ...options,
      ...(isTask
        ? {
            status: {
              type: 'string' as const,
              valueName: 'todo|doing|ai_done|done',
              choices: ['todo', 'doing', 'ai_done', 'done'],
              description: 'Keep tasks with this status',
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
          'opencove task list --status todo --space "Review"',
          'opencove task list --project @self -o table',
        ]
      : ['opencove note list', 'opencove note list --space "Review" --full'],
  })
}
export const taskNoteCommands = [
  kindList('task'),
  kindList('note'),
  taskRunCommand,
  defineCommand({
    path: ['task', 'claim'],
    summary: 'Claim a task for an existing agent',
    description:
      'Defaults to your authenticated agent. With a user credential, supply --agent. You can select your own agent or any agent you started, including their descendants. Task and selected agent must share a project and Space. An existing holder must release the task before another agent can claim it. Claiming does not start an agent.',
    connect: true,
    operation: 'task.claim',
    requireOperationDiscovery: true,
    options: {
      task: { ...selector('Select the task to claim'), required: true },
      agent: selector(
        'Select an existing agent; session grants can select their own agent or agents they started',
      ),
    },
    buildInput: ({ options: o }) => ({
      taskNodeId: o.task,
      ...(o.agent !== undefined ? { agentNodeId: o.agent } : {}),
    }),
    render: taskOutput,
    examples: [
      'opencove task claim --task "Review"',
      'opencove task claim --task task-123 --agent "Reviewer" --pretty',
    ],
  }),
  defineCommand({
    path: ['task', 'release'],
    summary: 'Release a task without stopping its agent',
    description:
      'The current holder, a coordinator that started the holder, or an authenticated user can release a task. Defaults to todo; use ai_done when the work is ready for review, or done when finished. Release preserves task history and does not stop the agent.',
    connect: true,
    operation: 'task.release',
    requireOperationDiscovery: true,
    options: {
      task: { ...selector('Select the task to release'), required: true },
      status: {
        type: 'string',
        valueName: 'todo|ai_done|done',
        choices: ['todo', 'ai_done', 'done'],
        description: 'Set the task status after release; defaults to todo',
      },
    },
    buildInput: ({ options: o }) => ({
      taskNodeId: o.task,
      ...(o.status !== undefined ? { status: o.status } : {}),
    }),
    render: taskOutput,
    examples: ['opencove task release --task "Review" --status ai_done'],
  }),
  defineCommand({
    path: ['note', 'append'],
    summary: 'Append text to a shared note',
    description:
      'Provide exactly one of --text or --text-file; use --text-file - for stdin. Preserves whitespace and separates entries with a blank line. Each append is limited to 64 KiB of UTF-8 text; the resulting note must fit within 1 MiB. Concurrent appends preserve commit order. Repeating a request may duplicate text; inspect the note after an uncertain outcome.',
    connect: true,
    operation: 'note.append',
    requireOperationDiscovery: true,
    options: {
      node: { ...selector('Select a note to append to'), required: true },
      text: {
        type: 'string',
        valueName: 'text',
        required: true,
        fileVariant: true,
        description: 'Append literal text without trimming whitespace',
      },
    },
    buildInput: ({ options: o }) => ({ nodeId: o.node, text: o.text }),
    render: declaredOutput(['revision', 'nodeId', 'appendedBytes', 'totalBytes'], { revision: 2 }),
    examples: [
      'opencove note append --node "Progress" --text "Review complete"',
      'opencove note append --node "Progress" --text-file ./result.txt',
      'opencove note append --node "Progress" --text-file -',
    ],
  }),
]
