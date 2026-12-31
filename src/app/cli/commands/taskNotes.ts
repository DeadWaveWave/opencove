import { defineCommand, type CommandContext, type OptionSpec } from '../core/command'
import { taskRunCommand } from './taskRun'
import { kindGetCommand, kindUpdateCommand } from './kindVerbs'
import { nodeKindOutput } from './outputContracts'
import { declaredOutput } from './declaredOutput'
import { nodeCommands } from './nodes'
import { nodeListOutput } from './outputContracts'
import { scopeFooter } from './listScope'
import {
  FULL_ROWS_HELP,
  NOTE_ROWS_HELP,
  compactList,
  notePreviewFooter,
  wantsFullRows,
  withSpaceNames,
} from './kindListRows'
import type { GetNodeResult, ListNodesResult } from '../../../shared/contracts/dto/nodeControl'
import type { TaskMutationResult } from '../../../shared/contracts/dto/taskMutation'
import { CliError } from '../core/errors'
import { shellWord } from '../core/shellWord'
import { wrongKindError } from '../core/wrongKind'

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
/**
 * claim and release also say how the status changed; a claim for another agent, that it was not
 * told. `status` alone stays the task's own status (node fields answer a task's data.status).
 */
const CLAIM_FIELDS = ['status.from', 'status.to', 'notified', 'agent.id', 'agent.title']
const claimOutput = {
  ...taskOutput,
  fields: [...taskOutput.fields, ...CLAIM_FIELDS],
  projectedEnvelopeFields: [...taskOutput.projectedEnvelopeFields, ...CLAIM_FIELDS],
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
        : `preview (first line, at most 80 characters), chars. ${NOTE_ROWS_HELP}`
    }${isTask ? ` ${FULL_ROWS_HELP}` : ''}`,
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
      tableFooter: (value: unknown, count: number) =>
        [scopeFooter(value, count, kind), isTask ? undefined : notePreviewFooter(value)]
          .filter(Boolean)
          .join('\n') || undefined,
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
type Placed = { id?: unknown; title?: unknown; space?: { id?: unknown } | null }
const line = (words: readonly string[]) => ['opencove', ...words.map(shellWord)].join(' ')

/**
 * A claim the Worker refused with facts only (nodeTaskMutations.ts): the CLI, which knows the
 * caller's words, adds what makes the claim possible. Task and agent in different Spaces: move the
 * task to the agent's Space (or the root canvas), then the same claim. A holder of another kind:
 * the one wrong-kind answer.
 */
function withClaimRefusalNext(error: unknown, argv: readonly string[] | undefined): unknown {
  if (!(error instanceof CliError)) {
    return error
  }
  const details = (error.details ?? {}) as {
    reason?: unknown
    task?: Placed
    agent?: Placed
    node?: { id?: unknown; title?: unknown; kind?: unknown }
    projectId?: unknown
  }
  if (details.reason === 'not_an_agent' && typeof details.node?.id === 'string') {
    const { id, title, kind } = details.node
    return wrongKindError({
      name: typeof title === 'string' && title ? title : id,
      wanted: 'agent',
      nodes: [{ id, ...(typeof kind === 'string' ? { kind } : {}) }],
      ...(typeof details.projectId === 'string' ? { projectId: details.projectId } : {}),
      writes: true,
    })
  }
  const taskId = details.task?.id
  if (details.reason !== 'different_space' || typeof taskId !== 'string' || !argv) {
    return error
  }
  const spaceId = details.agent?.space?.id
  const move = ['node', 'move', '--node', taskId]
  const destination = typeof spaceId === 'string' ? ['--to', spaceId] : ['--root-canvas']
  return new CliError(
    error.code,
    error.exitCode,
    error.message,
    error.hint,
    error.details,
    error.debugMessage,
    [line([...move, ...destination]), line(argv)],
  )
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
    color: true,
    summary: "Change a task's title, requirement, status, priority or tags",
    description: 'ai_done means ready for review.',
    examples: [
      'opencove task update "Fix login" --status doing --priority high',
      'opencove task update node-123 --requirement-file ./spec.md',
    ],
  }),
  kindUpdateCommand('task', {
    path: ['task', 'done'],
    fixed: { status: 'done' },
    summary: 'Mark a task done and release the agent that holds it',
    description:
      'task update --status done; a released agent keeps running. While a task is in doing, only its holder, an agent that started the holder, or a person ends it.',
    examples: ['opencove task done "Fix login"', 'opencove task done node-123 --dry-run'],
  }),
  kindUpdateCommand('note', {
    color: true,
    summary: "Replace a note's text or title",
    description: 'note append adds text instead.',
    examples: [
      'opencove note update Progress --text "Build green"',
      'opencove note update node-123 --text-file ./notes.md',
    ],
  }),
  taskRunCommand,
  defineCommand({
    path: ['task', 'claim'],
    summary: 'Link a task to an agent and set it to doing; starts nothing',
    description:
      'Default: your agent; a person passes --agent. Another agent is not told (agent prompt tells it); below Operator, one your tree started. Same Space; release a held task first.',
    connect: true,
    operation: 'task.claim',
    requireOperationDiscovery: true,
    options: {
      task: { ...selector('Task to claim'), required: true },
      agent: { ...selector('Agent that takes the task (default: yours)'), nodeKinds: ['agent'] },
    },
    buildInput: ({ options: o }) => ({
      taskNodeId: o.task,
      ...(o.agent !== undefined ? { agentNodeId: o.agent } : {}),
    }),
    async execute(ctx) {
      let claimed: TaskMutationResult
      try {
        claimed = (await ctx.invoke('task.claim', ctx.input)) as TaskMutationResult
      } catch (error) {
        throw withClaimRefusalNext(error, ctx.argv)
      }
      if (claimed.notified === false) {
        // A fact, not a command: the CLI cannot write the caller's prompt to that agent.
        const name = claimed.agent?.title || claimed.agent?.id || 'The agent'
        ctx.io.stderr.write(`${JSON.stringify(name)} was not told.\n`)
      }
      return claimed
    },
    render: claimOutput,
    examples: [
      'opencove task claim --task "Fix login"',
      'opencove task claim --task node-123 --agent Reviewer',
    ],
  }),
  defineCommand({
    path: ['task', 'release'],
    summary: 'Release a task without stopping its agent',
    description:
      'The holder, an agent that started it, an Operator-level agent or a person releases it. ai_done: ready for review.',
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
    render: claimOutput,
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
