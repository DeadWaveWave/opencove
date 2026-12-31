import type { CommandContext } from '../core/command'
import { CliError } from '../core/errors'
import { commandLine } from '../core/shellWord'
import { answerLostBehindHome, outcomeUnknown } from '../core/transport'

/**
 * The hint of a start whose answer was lost behind Home. Home shows no window for it, so the list is
 * read first but proves nothing when it holds no such terminal.
 */
export function readOtherWorkerFirst(command: string): string {
  return `Read the terminals before running the command again. What started only on the other Worker has no window here: when none is listed, look on that machine whether ${JSON.stringify(command)} runs.`
}

/** The terminals where `terminal run` was to start its own. */
function terminalsOfRun(ctx: CommandContext): string {
  const { space, projectId } = ctx.input as {
    space?: { kind: string; spaceId?: string }
    projectId?: string
  }
  return space?.kind === 'spaceId' && space.spaceId
    ? commandLine('opencove', 'terminal', 'list', '--space', space.spaceId)
    : projectId
      ? commandLine('opencove', 'terminal', 'list', '--project', projectId)
      : commandLine('opencove', 'terminal', 'list')
}

/** The error of a `terminal run` whose start failed; a lost answer says that the command may run. */
export function runStartError(ctx: CommandContext, command: string, error: unknown): unknown {
  if (!(error instanceof CliError) || !outcomeUnknown(error)) {
    return error
  }
  const behindHome = answerLostBehindHome(error)
  return new CliError(
    error.code,
    error.exitCode,
    behindHome
      ? 'The other Worker was asked to start the command and gave no answer: it is not known whether it started.'
      : error.message,
    behindHome ? readOtherWorkerFirst(command) : error.hint,
    error.details,
    error.debugMessage,
    [terminalsOfRun(ctx)],
  )
}
