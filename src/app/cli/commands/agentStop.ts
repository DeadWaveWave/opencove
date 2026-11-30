import type { DeleteNodeResult, GetNodeResult } from '../../../shared/contracts/dto/nodeControl'
import { defineCommand } from '../core/command'
import { CliError } from '../core/errors'
import { declaredOutput } from './declaredOutput'
import { stringOption } from './nodes'

export const agentStopCommand = defineCommand({
  path: ['agent', 'stop'],
  connect: true,
  mutation: true,
  summary: 'Close an agent window',
  description: [
    'Close an agent window, the same as Close in the app: the node and its process end and the next start does not resume it. Its replies stay readable by full node ID for 30 days (opencove agent read --node <id>). Terminals are refused: closing a terminal also ends its shell, so run opencove node delete --node <id> to do that on purpose.',
    'Returns {nodeId, sessionId, closed: true, runtimeCleanup: {attempted, ok}}. An agent that already exited is closed too. If the process could not be confirmed stopped, a notice goes to stderr and the exit code stays 0, because the window is gone. Close only agents you started or were asked to close; read their reply first if you need it. Stopping never sends terminal input.',
  ].join('\n\n'),
  options: { node: stringOption('Node ID', true) },
  examples: ['opencove agent stop --node "Lead"'],
  render: declaredOutput(
    [
      'nodeId',
      'sessionId',
      'closed',
      'runtimeCleanup',
      'runtimeCleanup.attempted',
      'runtimeCleanup.ok',
    ],
    {
      nodeId: 'node-123',
      sessionId: 'session-123',
      closed: true,
      runtimeCleanup: { attempted: true, ok: true },
    },
  ),
  async execute(ctx) {
    const nodeId = String(ctx.options.node)
    const { node } = (await ctx.invoke('node.get', { nodeId }, { fresh: true })) as GetNodeResult
    if (node.kind === 'terminal') {
      throw new CliError(
        'node.unsupported_operation',
        1,
        `${JSON.stringify(node.title)} is a terminal window; agent stop closes agent windows only, and closing a terminal also ends its shell.`,
        `To close it anyway, run "opencove node delete --node ${nodeId}".`,
      )
    }
    if (node.kind !== 'agent') {
      throw new CliError(
        'agent.not_found',
        1,
        `${JSON.stringify(node.title)} is not an agent window.`,
        'Use "opencove agent list" to find an agent to close.',
      )
    }
    // One close path: the Worker's node.delete, shared with every other way a window is removed.
    const { runtimeCleanup } = (await ctx.invoke('node.delete', { nodeId })) as DeleteNodeResult
    if (runtimeCleanup.attempted && !runtimeCleanup.ok) {
      ctx.io.stderr.write(
        'Notice: the window was closed, but OpenCove could not confirm that its agent process stopped.\n',
      )
    }
    return { nodeId, sessionId: node.sessionId ?? null, closed: true, runtimeCleanup }
  },
})
