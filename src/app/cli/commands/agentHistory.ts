import { defineCommand } from '../core/command'
import { CliError } from '../core/errors'
import { stringOption } from './nodes'
import { declaredOutput } from './declaredOutput'

export const agentHistoryClearCommand = defineCommand({
  path: ['agent', 'history', 'clear'],
  connect: true,
  mutation: true,
  operation: 'agent.history.clear',
  summary: 'Delete a node’s stored replies; the node stays',
  description:
    'Clears the replies OpenCove stored (archive and memory) for every session of the node, also for a closed window by full node ID. Never touches the node, provider transcripts or backups, run state or delivery records. Exit 1 when the archive is unavailable (memory is still cleared) or the agent runs on another Worker (details.reason: remote_history_unavailable).',
  options: { node: { ...stringOption('Node ID', true), acceptClosedNodeIds: true } },
  buildInput: ({ options }) => ({ nodeId: options.node }),
  render: declaredOutput(
    ['nodeId', 'memoryRemoved', 'archive', 'archive.status', 'archive.removed'],
    {
      nodeId: 'node-123',
      memoryRemoved: 2,
      archive: { status: 'cleared', removed: 3 },
    },
  ),
  examples: ['opencove agent history clear --node Reviewer'],
  async execute(ctx) {
    try {
      return await ctx.invoke('agent.history.clear', ctx.input)
    } catch (error) {
      if (error instanceof CliError && error.code === 'common.unavailable') {
        const details = error.details as { reason?: string; memoryRemoved?: number } | undefined
        if (details?.reason === 'remote_history_unavailable') {
          throw new CliError(
            error.code,
            1,
            `Removed ${details.memoryRemoved ?? 0} local records. OpenCove keeps no replies for an agent that runs on another Worker, so nothing was deleted there; that Worker keeps them only in memory until the agent's session ends.`,
            undefined,
            error.details,
          )
        }
        if (details?.reason === 'archive_unavailable') {
          throw new CliError(
            error.code,
            1,
            `Removed ${details.memoryRemoved ?? 0} in-memory records; archive unavailable, stored archive replies could not be cleared.`,
            'Restore archive access and retry the clear; provider transcripts and backups are unchanged.',
            error.details,
          )
        }
      }
      throw error
    }
  },
})
