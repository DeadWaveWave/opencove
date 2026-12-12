import type { GetNodeResult } from '../../../shared/contracts/dto/nodeControl'
import type { AgentReloadResult } from '../../../shared/contracts/dto/agentReload'
import { defineCommand, type CommandContext } from '../core/command'
import { CliError, usage, withMessage } from '../core/errors'
import { shellWord } from '../core/shellWord'
import { declaredOutput } from './declaredOutput'
import { stringOption } from './nodes'

/** Equal to the Worker's agent.reload default, so a plain restart sends no timeoutMs. */
const DEFAULT_TIMEOUT_MS = 30_000
const POLL_INTERVAL_MS = 250
/** The Worker's claim window plus transport slack, on top of the time given to the window. */
const RELOAD_TRANSPORT_SLACK_MS = 8_000
/** The longest the Worker waits for the window's reload outcome; the rebind poll may wait longer. */
const RELOAD_OUTCOME_MAX_MS = 60_000

function presentRefusal(error: unknown, node: string): unknown {
  if (!(error instanceof CliError)) {
    return error
  }
  const reason = (error.details as { reason?: unknown } | undefined)?.reason
  if (reason === 'including_self_required') {
    return withMessage(
      error,
      'This is your own agent: restarting it ends the turn that asked for it. Nothing was changed.',
      'To restart yourself anyway, repeat the command with --including-self.',
    )
  }
  if (reason === 'not_created_by_caller') {
    return withMessage(
      error,
      'You can restart only agents that you or agents you started created. Nothing was changed.',
      "Ask the user to click Reload session in the agent's header.",
    )
  }
  if (reason === 'not_agent') {
    return withMessage(
      error,
      'Only agent windows can be restarted. Nothing was changed.',
      'Check what kind of node this is.',
      [`opencove node get --node ${shellWord(node)}`],
    )
  }
  return error
}

async function readSessionId(ctx: CommandContext, nodeId: string): Promise<string | null> {
  const { node } = (await ctx.invoke('node.get', { nodeId }, { fresh: true })) as GetNodeResult
  return node.sessionId ?? null
}

export const agentRestartCommand = defineCommand({
  path: ['agent', 'restart'],
  connect: true,
  mutation: true,
  operation: 'agent.reload',
  requireOperationDiscovery: true,
  // The node is resolved first; the Worker validates the reload request.
  serverValidation: true,
  summary: "Restart an agent's session, as Reload session in its header does",
  description: [
    "Do what the agent header's Reload session does: the agent starts again, resuming its conversation when OpenCove can. The OpenCove window showing the agent's project performs it; the user's view is never switched. Returns once the node has a new session: {changed: true, nodeId, previousSessionId, sessionId, warnings: []}. With no window showing the project: agent.restart_unavailable, nothing changed. When the window reports that the restart failed: agent.restart_failed (exit 1) with its reason. After a timeout (exit 124), do not repeat it.",
    'You can restart agents your creation tree started (any agent at the Operator level). Your own agent needs --including-self: restarting it ends your turn.',
  ].join('\n\n'),
  options: {
    node: stringOption('Agent node selector', true),
    'including-self': {
      type: 'boolean',
      description: 'Allow restarting your own agent, which ends your current turn',
    },
    timeout: {
      type: 'number',
      valueName: 'duration',
      description: 'How long to wait for the new session (default: 30s)',
    },
  },
  examples: [
    'opencove agent restart --node "Reviewer"',
    'opencove agent restart --node node-123 --timeout 1m',
  ],
  validateBeforeConnect: ({ options: o }) => {
    if (
      o.timeout !== undefined &&
      (!Number.isSafeInteger(o.timeout) || Number(o.timeout) < 1000 || Number(o.timeout) > 600000)
    ) {
      usage('The restart timeout must be from 1s to 10m, for example --timeout 30s.')
    }
  },
  render: declaredOutput(['changed', 'nodeId', 'previousSessionId', 'sessionId', 'warnings'], {
    changed: true,
    nodeId: 'node-123',
    previousSessionId: 'session-123',
    sessionId: 'session-456',
    warnings: [],
  }),
  async execute(ctx) {
    const selector = String(ctx.options.node)
    const timeoutMs = Number(ctx.options.timeout ?? DEFAULT_TIMEOUT_MS)
    const deadline = ctx.io.now() + timeoutMs
    const { node } = (await ctx.invoke(
      'node.get',
      { nodeId: selector },
      { fresh: true },
    )) as GetNodeResult
    let reload: AgentReloadResult
    try {
      reload = (await ctx.invoke(
        'agent.reload',
        {
          nodeId: node.id,
          ...(ctx.options['including-self'] === true ? { includingSelf: true } : {}),
          // Sent only when asked: the Worker's default is the same 30s.
          ...(ctx.options.timeout !== undefined
            ? { timeoutMs: Math.min(timeoutMs, RELOAD_OUTCOME_MAX_MS) }
            : {}),
        },
        { timeoutMs: Math.min(timeoutMs, RELOAD_OUTCOME_MAX_MS) + RELOAD_TRANSPORT_SLACK_MS },
      )) as AgentReloadResult
    } catch (error) {
      throw presentRefusal(error, node.id)
    }
    if (!reload.accepted) {
      throw new CliError(
        'agent.restart_unavailable',
        1,
        "Restarting needs the OpenCove window that shows this agent. Ask the user to click Reload session in the agent's header. Nothing was changed.",
        undefined,
        { reason: 'no_window', nodeId: reload.nodeId, projectId: reload.projectId },
      )
    }
    if (reload.completed && !reload.ok) {
      const check = `opencove node get --node ${shellWord(reload.nodeId)}`
      const reason = reload.message?.trim() || 'The OpenCove window did not say why.'
      throw new CliError(
        'agent.restart_failed',
        1,
        `The agent did not restart: ${reason.replace(/\.?$/, '.')} The agent node shows the failure.`,
        "Ask the user to fix the cause, then click Reload session in the agent's header or run agent restart again.",
        {
          reason: 'reload_failed',
          nodeId: reload.nodeId,
          previousSessionId: reload.previousSessionId,
        },
        undefined,
        [check],
      )
    }
    const { previousSessionId } = reload
    for (;;) {
      const sessionId = await readSessionId(ctx, reload.nodeId)
      if (sessionId && sessionId !== previousSessionId) {
        return { changed: true, nodeId: reload.nodeId, previousSessionId, sessionId, warnings: [] }
      }
      if (ctx.io.now() >= deadline) {
        const check = `opencove node get --node ${shellWord(reload.nodeId)} --fields sessionId`
        throw new CliError(
          'agent.restart_unconfirmed',
          124,
          `The OpenCove window accepted the restart, but the agent was not bound to a new session in time. Do not repeat agent restart: the restart may still finish.`,
          'Check the agent: its sessionId changes when the restart finishes.',
          { reason: 'rebind_timeout', nodeId: reload.nodeId, previousSessionId },
          undefined,
          [check],
        )
      }
      await new Promise(resolve => setTimeout(resolve, POLL_INTERVAL_MS))
    }
  },
})
