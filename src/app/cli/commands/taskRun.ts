import type { GetNodeResult } from '../../../shared/contracts/dto/nodeControl'
import { SELECTABLE_AGENT_PROVIDERS } from '../../../shared/contracts/agentProviderSelection'
import { validateTurnWaitOptions } from '../core/agentTurnComposition'
import { defineCommand, type CommandContext } from '../core/command'
import { CliError, usage } from '../core/errors'
import { commandLine } from '../core/shellWord'
import { optionWord } from '../core/wordEdits'
import { mutateNode } from './nodeMutation'
import { createdAgentWaitOutput, nodeKindOutput } from './outputContracts'

const LIVE_AGENT_STATUSES = new Set(['running', 'standby', 'waiting', 'restoring'])

async function readNode(
  ctx: CommandContext,
  nodeId: string,
): Promise<GetNodeResult['node'] | null> {
  try {
    return ((await ctx.invoke('node.get', { nodeId }, { fresh: true })) as GetNodeResult).node
  } catch (error) {
    if (error instanceof CliError && error.code === 'node.not_found') {
      return null
    }
    throw error
  }
}

/**
 * Refuse before launch when the task still holds an agent window; the Worker would too. Run in
 * the app reuses that window and starts a new session in it, which only a renderer can do, so
 * the refusal names what the CLI can do instead: talk to a live agent, or for an ended one
 * resume it in its window (agent restart, needs an open OpenCove window) or release the task
 * and run it in a new window.
 */
async function assertTaskHasNoAgent(ctx: CommandContext, task: GetNodeResult['node']) {
  const linked = 'linkedAgentNodeId' in task.data ? task.data.linkedAgentNodeId : null
  const agent = linked ? await readNode(ctx, linked) : null
  if (!agent || agent.kind !== 'agent') {
    return
  }
  const live = LIVE_AGENT_STATUSES.has(agent.status ?? '')
  // Only the caller's own prompt is offered back: the running agent already got the requirement.
  const prompt = typeof ctx.options.prompt === 'string' ? ctx.options.prompt : ''
  throw new CliError(
    'task.already_claimed',
    1,
    live
      ? `Task ${JSON.stringify(task.title)} already has a running agent (${agent.id}): read its reply or send it the next instruction. Nothing was started.`
      : `Task ${JSON.stringify(task.title)} is still linked to the agent window ${agent.id}, whose session ended (${agent.status ?? 'ended'}). Run in the app starts a new session in that window; the CLI cannot. Release the task and run it again for a new agent window, or resume the old session with agent restart (an OpenCove window must show the project). Nothing was started.`,
    undefined,
    { taskNodeId: task.id, agentNodeId: agent.id },
    undefined,
    live
      ? [
          commandLine('opencove', 'agent', 'read', '--node', agent.id),
          ...(prompt
            ? [
                commandLine(
                  'opencove',
                  'agent',
                  'prompt',
                  '--node',
                  agent.id,
                  ...optionWord('text', prompt),
                ),
              ]
            : []),
        ]
      : [
          commandLine('opencove', 'task', 'release', '--task', task.id),
          commandLine('opencove', 'task', 'run', '--task', task.id),
          commandLine('opencove', 'agent', 'restart', '--node', agent.id),
        ],
  )
}

export const taskRunCommand = defineCommand({
  path: ['task', 'run'],
  summary: 'Start an agent on a task, like Run in the app',
  description:
    "The agent starts in the task's Space, linked to it, and the task moves to doing; the prompt is the requirement unless --prompt. Refused while the task is linked to an agent window. With --wait every ended turn exits 0 (check outcome); after a timeout never run it again: agent wait.",
  examples: [
    'opencove task run "Fix login" --wait --read --timeout 10m',
    'opencove task run --task node-123 --provider codex -q',
  ],
  connect: true,
  mutation: true,
  operation: 'node.create',
  // The create request is built in execute, after reading the task.
  serverValidation: true,
  quietIdPath: 'node.id',
  render: nodeKindOutput('agent', true),
  selectRender: ({ options }) =>
    options.wait ? createdAgentWaitOutput() : nodeKindOutput('agent', true),
  options: {
    task: {
      type: 'string',
      selector: 'node',
      valueName: 'selector',
      required: true,
      description: 'Task to run',
    },
    provider: {
      type: 'string',
      valueName: 'id',
      choices: [...SELECTABLE_AGENT_PROVIDERS],
      description: `${SELECTABLE_AGENT_PROVIDERS.join('|')} (default: Settings)`,
    },
    model: { type: 'string', valueName: 'id', description: 'Agent model' },
    prompt: {
      type: 'string',
      valueName: 'text',
      fileVariant: true,
      description: 'Use this prompt instead of the task requirement',
    },
    wait: { type: 'boolean', description: 'Wait for the first turn' },
    read: {
      type: 'boolean',
      description: "Include the first turn's reply; needs --wait",
    },
    timeout: {
      type: 'number',
      valueName: 'duration',
      description: 'First-turn wait budget (default 20s)',
    },
  },
  validateBeforeConnect: ({ options }) => {
    validateTurnWaitOptions(options)
    if (typeof options.prompt === 'string' && !options.prompt.trim()) {
      usage('--prompt is empty: give the agent some text, or omit --prompt to use the requirement.')
    }
  },
  async execute(ctx) {
    const taskId = String(ctx.options.task)
    const task = await readNode(ctx, taskId)
    if (!task || task.kind !== 'task' || task.data.kind !== 'task') {
      throw new CliError(
        task ? 'node.unsupported_operation' : 'node.not_found',
        1,
        task
          ? `${JSON.stringify(task.title)} is not a task. Nothing was started.`
          : `Task ${JSON.stringify(taskId)} was not found. Nothing was started.`,
        undefined,
        undefined,
        undefined,
        ['opencove task list'],
      )
    }
    await assertTaskHasNoAgent(ctx, task)
    const prompt =
      typeof ctx.options.prompt === 'string' ? ctx.options.prompt : task.data.requirement
    if (ctx.options.wait && !prompt.trim()) {
      // node create agent --wait refuses the same input: a blank prompt never starts a turn.
      usage(
        `Task ${JSON.stringify(task.title)} has an empty requirement, so --wait has no turn to wait for. Nothing was started.`,
        'Pass --prompt with text, or give the task a requirement first (node update task, --requirement).',
        [commandLine('opencove', 'node', 'get', '--node', task.id)],
      )
    }
    ctx.input = {
      kind: 'agent',
      ...(task.spaceId
        ? { space: { kind: 'spaceId', spaceId: task.spaceId } }
        : { projectId: task.projectId }),
      data: {
        prompt,
        provider: ctx.options.provider,
        model: ctx.options.model,
        taskNodeId: task.id,
      },
    }
    return mutateNode(ctx, 'agent', true)
  },
})
