import type { CreateNodeInput, CreateNodeResult } from '../../../shared/contracts/dto/nodeControl'
import { unknownOutcomeDetails } from '../../../shared/errors/unknownOutcome'
import type { CommandContext } from '../core/command'
import { CliError } from '../core/errors'
import { commandLine } from '../core/shellWord'
import { answerLostBehindHome, outcomeUnknown } from '../core/transport'
import type { TerminalNode } from './terminalRun'
import { readOtherWorkerFirst } from './terminalUnknownStart'

/** How many more times a creation whose answer was lost is asked, and the pause before each. */
const REPEATS = 2
const REPEAT_PAUSE_MS = 500

/**
 * The creation of a restart's terminal, sent once per attempt and repeated only while its answer
 * is lost on the way from Home. The input carries the restart's `attemptId`, so Home answers a repeat
 * with the terminal the first request started (`repeated: true`) instead of starting the command
 * again. Home does not send it on: an answer lost behind Home is never asked for again.
 * `unanswered` counts the requests that got no answer, so a later message claims nothing about
 * them.
 */
export async function createReplacement(
  ctx: CommandContext,
  input: CreateNodeInput,
): Promise<
  | { ok: true; result: CreateNodeResult; unanswered: number }
  | { ok: false; error: unknown; unanswered: number }
> {
  let unanswered = 0
  for (let attempt = 0; ; attempt++) {
    try {
      const result = (await ctx.invoke('node.create', input, {
        timeoutMs: 20_000,
      })) as CreateNodeResult
      return { ok: true, result, unanswered }
    } catch (error) {
      if (!outcomeUnknown(error)) {
        return { ok: false, error, unanswered }
      }
      unanswered += 1
      // An interrupt ends the restart: the caller asked to stop, so nothing more is sent.
      const interrupted = error instanceof CliError && error.code === 'cli.interrupted'
      if (attempt === REPEATS || interrupted || answerLostBehindHome(error)) {
        return { ok: false, error, unanswered }
      }
      // An interrupt during the pause stops the next request before it is sent.
      await new Promise(resolve => setTimeout(resolve, REPEAT_PAUSE_MS))
    }
  }
}

/** The read that shows the terminals in the old terminal's Space (or on its root canvas). */
export function terminalsAround(old: TerminalNode): string {
  return old.spaceId
    ? commandLine('opencove', 'terminal', 'list', '--space', old.spaceId)
    : commandLine('opencove', 'terminal', 'list', '--root-canvas', '--project', old.projectId)
}

/** The hint once it is not known whether this restart started its terminal. */
export function readTerminalsFirst(old: TerminalNode): string {
  return `Read the terminals before running the command again: a terminal titled ${JSON.stringify(old.title)} that runs ${JSON.stringify(old.terminal.command)} beside ${old.id} is the one this restart started.`
}

/**
 * No request for the new terminal got a clear answer: it may run. Nothing suggests running the
 * command again: the caller reads the terminals first.
 */
export function unknownCreation(error: CliError, old: TerminalNode, stopped: boolean): CliError {
  const started = `the new terminal that takes the place of ${old.id}`
  const cause = /[.!?]$/u.test(error.message) ? error.message : `${error.message}.`
  const behindHome = answerLostBehindHome(error)
  const unknown = behindHome
    ? `The other Worker was asked to start ${started} and gave no answer: it is not known whether it started.`
    : `${cause} The Worker did not answer whether it started ${started}.`
  return new CliError(
    error.code,
    error.exitCode,
    `${unknown}${stopped ? ` The old terminal ${old.id} was stopped.` : ''}`,
    behindHome ? readOtherWorkerFirst(String(old.terminal.command)) : readTerminalsFirst(old),
    {
      ...(error.details && typeof error.details === 'object' ? error.details : {}),
      ...unknownOutcomeDetails(behindHome ? 'home_to_worker' : 'cli_to_home'),
      replacedNodeId: old.id,
    },
    error.debugMessage,
    [terminalsAround(old)],
  )
}

/**
 * What a restart says it left behind once no terminal of its own is known: after a request whose
 * answer was lost, it does not know whether it started one.
 */
export function startedNothing(unanswered: number): string {
  return unanswered > 0
    ? 'it is not known whether this restart started a terminal (an earlier request got no answer)'
    : 'this restart started nothing'
}
