import { CliError } from './errors'
import { shellWord } from './shellWord'

/**
 * One self-protection refusal for every command that would close the caller (node delete,
 * space archive, project remove, agent restart): the Worker refuses with
 * common.invalid_input / including_self_required, and the CLI, which alone knows the caller's
 * own words, offers the same command with --including-self as the next step.
 */
export function withIncludingSelfNext(error: CliError, argv: readonly string[]): CliError {
  const reason = (error.details as { reason?: unknown } | undefined)?.reason
  if (
    error.code !== 'common.invalid_input' ||
    reason !== 'including_self_required' ||
    argv.includes('--including-self')
  ) {
    return error
  }
  const repeat = ['opencove', ...argv.map(shellWord), '--including-self'].join(' ')
  return new CliError(
    error.code,
    error.exitCode,
    error.message,
    error.hint ?? 'Preview what it would remove with --dry-run before you repeat it.',
    error.details,
    error.debugMessage,
    [repeat, ...(error.next ?? []).filter(command => command !== repeat)],
  )
}
