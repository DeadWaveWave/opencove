import { defineCommand } from '../core/command'
import { CliError } from '../core/errors'
import { shellWord } from '../core/shellWord'
import { readTerminalNode } from './terminalRun'

/**
 * `terminal restart` names an intent the CLI cannot perform in place: the OpenCove window that
 * shows a terminal binds its session (the app's Retry runs there), so the Worker cannot give the
 * same window a new session. It answers with the commands that start the same command again next
 * to the terminal, stopping it first when it still runs. It never changes anything.
 */
export const terminalRestartCommand = defineCommand({
  path: ['terminal', 'restart'],
  summary: "Say how to start a terminal's command again",
  description:
    'The OpenCove window showing a terminal binds its session, so the CLI cannot restart it in place. Refuses (exit 1, nothing changed); next stops it if running, then runs its recorded command next to it.',
  connect: true,
  operation: 'node.get',
  options: {
    node: {
      type: 'string',
      valueName: 'selector',
      required: true,
      description: 'Select the terminal',
    },
  },
  examples: ['opencove terminal restart --node "Dev server"'],
  buildInput: ({ options: o }) => ({ nodeId: o.node }),
  async execute(ctx) {
    const node = await readTerminalNode(ctx, String(ctx.options.node))
    const { command, state } = node.terminal
    const id = shellWord(node.id)
    const next = [
      ...(state === 'running' ? [`opencove terminal stop --node ${id}`] : []),
      command
        ? `opencove terminal run ${shellWord(command)} --near ${id}`
        : `opencove node create terminal --near ${id}`,
    ]
    throw new CliError(
      'terminal.restart_unavailable',
      1,
      `A terminal cannot be restarted in its own window from the CLI: the OpenCove window showing it binds its session. Nothing was changed. ${
        command
          ? 'Start the same command again next to it'
          : 'No command is recorded for it; open a new shell next to it'
      }${state === 'running' ? ', after stopping it' : ''}.`,
      undefined,
      { reason: 'needs_window', nodeId: node.id, state, command },
      undefined,
      next,
    )
  },
})
