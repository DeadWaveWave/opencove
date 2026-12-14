import type { Command } from './command'
import { CliError } from './errors'
import { shellWord } from './shellWord'

/**
 * One self-protection refusal for every command that would close the caller (node delete,
 * space archive, project remove, agent restart): the Worker refuses with
 * common.invalid_input / including_self_required, and the CLI, which alone knows the caller's
 * own words, offers the same command with --including-self as the next step.
 */
/** What each refused verb would do to the caller, as its hint says it. */
const VERB_EFFECT: Record<string, string> = {
  delete: 'remove',
  remove: 'remove',
  stop: 'stop',
  archive: 'archive',
}

/** The hint when the refusal carries none: preview with --dry-run, in the verb's own words. */
function selfHint(command: Pick<Command, 'path' | 'options'> | undefined): string {
  const verb = command?.path.at(-1) ?? ''
  return command?.options?.['dry-run']
    ? `Preview what it would ${VERB_EFFECT[verb] ?? 'change'} with --dry-run before you repeat it.`
    : 'Repeat it with --including-self only if you mean to include your own node.'
}

export function withIncludingSelfNext(
  error: CliError,
  argv: readonly string[],
  refused?: Pick<Command, 'path' | 'options'>,
): CliError {
  const reason = (error.details as { reason?: unknown } | undefined)?.reason
  if (
    error.code !== 'common.invalid_input' ||
    reason !== 'including_self_required' ||
    argv.includes('--including-self')
  ) {
    return error
  }
  // Before a `--` separator: after it the flag would be one more word of the command's text.
  const end = argv.indexOf('--')
  const words = [...argv]
  words.splice(end === -1 ? words.length : end, 0, '--including-self')
  const repeat = ['opencove', ...words.map(shellWord)].join(' ')
  return new CliError(
    error.code,
    error.exitCode,
    error.message,
    error.hint ?? selfHint(refused),
    error.details,
    error.debugMessage,
    [repeat, ...(error.next ?? []).filter(command => command !== repeat)],
  )
}
