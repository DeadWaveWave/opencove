import type { GetNodeResult } from '../../../shared/contracts/dto/nodeControl'
import { AGENT_PROVIDER_IDS } from '../../../shared/contracts/dto'
import { validateTurnWaitOptions } from '../core/agentTurnComposition'
import { defineCommand, type CommandContext } from '../core/command'
import { CliError, usage } from '../core/errors'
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

/** Refuse before launch when the task still holds an agent window; the Worker would too. */
async function assertTaskHasNoAgent(ctx: CommandContext, task: GetNodeResult['node']) {
  const linked = 'linkedAgentNodeId' in task.data ? task.data.linkedAgentNodeId : null
  const agent = linked ? await readNode(ctx, linked) : null
  if (!agent || agent.kind !== 'agent') {
    return
  }
  const live = LIVE_AGENT_STATUSES.has(agent.status ?? '')
  throw new CliError(
    'task.already_claimed',
    1,
    live
      ? `Task ${JSON.stringify(task.title)} already has a running agent (${agent.id}). Nothing was started.`
      : `Task ${JSON.stringify(task.title)} is still linked to the agent window ${agent.id} (${agent.status ?? 'ended'}). Nothing was started.`,
    live
      ? 'Send that agent a message with agent prompt --node <id> --text "…", or close it first if the task should start over.'
      : 'Close that window or release the task, then run it again.',
    { taskNodeId: task.id, agentNodeId: agent.id },
    undefined,
    live
      ? [`opencove agent get --node ${agent.id}`, `opencove agent read --node ${agent.id}`]
      : [`opencove agent stop --node ${agent.id}`, `opencove task release --task ${task.id}`],
  )
}

export const taskRunCommand = defineCommand({
  path: ['task', 'run'],
  summary: 'Start an agent on a task, like Run in the app',
  description:
    "Starts an agent linked to the task in the task's Space (root canvas for a root task) and moves the task to doing. The prompt is the task requirement unless --prompt or --prompt-file is given. Refused when the task is still linked to an agent window. --wait, --read and --timeout behave as in node create agent.",
  examples: [
    'opencove task run --task "Review"',
    'opencove task run --task task-123 --provider codex --wait --read --timeout 10m',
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
      description: 'Select the task to run',
    },
    provider: {
      type: 'string',
      valueName: 'id',
      choices: [...AGENT_PROVIDER_IDS],
      description: 'Select the agent provider; omit to use the configured default',
    },
    model: { type: 'string', valueName: 'id', description: 'Select the agent model' },
    prompt: {
      type: 'string',
      valueName: 'text',
      fileVariant: true,
      description: 'Use this prompt instead of the task requirement',
    },
    wait: { type: 'boolean', description: 'Wait for the initial prompt turn to end' },
    read: {
      type: 'boolean',
      description: 'Include the exact initial turn reply; requires --wait',
    },
    timeout: {
      type: 'number',
      valueName: 'duration',
      description: 'First-turn identification and wait budget (default 20s; minimum 250ms)',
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
        [`opencove node get --node ${task.id}`],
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
