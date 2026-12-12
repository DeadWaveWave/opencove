import type { Command } from './command'
import { resolveCommandPath } from './commandResolution'
import type { CliError } from './errors'

const PREVIEW = '--dry-run'

/** The words that open a printed `opencove …` command, quoted ones included, up to its options. */
function leadingWords(commandLine: string): string[] | undefined {
  const words: string[] = []
  for (const match of commandLine.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) {
    const bare = match[3]
    if (bare?.startsWith('-')) {
      break
    }
    words.push(match[1] ?? match[2] ?? bare)
  }
  return words[0] === 'opencove' ? words.slice(1) : undefined
}

function asPreview(commandLine: string, commands: readonly Command[]): string {
  if (commandLine.split(/\s+/).includes(PREVIEW)) {
    return commandLine
  }
  const lead = leadingWords(commandLine)
  const command = lead && resolveCommandPath(commands, lead)
  return command?.options?.['dry-run'] ? `${commandLine} ${PREVIEW}` : commandLine
}

/**
 * A preview stays a preview. When the refused command carried --dry-run, every command the
 * refusal offers that can preview carries it too (the CLI's own `next` and the Worker's, in
 * details), so following an answer never writes what the caller only asked to see. The error is
 * changed in place: what it remembers about its details stays with it.
 */
export function withPreviewNext(
  error: CliError,
  argv: readonly string[],
  commands: readonly Command[],
): CliError {
  if (!argv.includes(PREVIEW)) {
    return error
  }
  const preview = (list: readonly string[]) => list.map(line => asPreview(line, commands))
  if (error.next) {
    error.next = preview(error.next)
  }
  const details = error.details
  if (details && typeof details === 'object' && !Array.isArray(details)) {
    const record = details as { next?: unknown }
    if (Array.isArray(record.next) && record.next.every(item => typeof item === 'string')) {
      record.next = preview(record.next as string[])
    }
  }
  return error
}
