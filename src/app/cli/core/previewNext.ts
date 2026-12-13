import { decodeShellWords } from '../../../shared/utils/shellCommand'
import { canonicalWords, globals } from './args'
import type { Command } from './command'
import { guessMayRun, resolveCommandPath } from './commandResolution'
import type { CliError } from './errors'
import { commandLine } from './shellWord'
import { flagValue, previewWords } from './wordEdits'

const PREVIEW = 'dry-run'

/** The command a printed `opencove …` line runs, with its words; undefined for any other line. */
export function printedCommand(line: string, commands: readonly Command[]) {
  const words = decodeShellWords(line)
  if (!words || words[0] !== 'opencove') {
    return undefined
  }
  const rest = words.slice(1)
  const firstOption = rest.findIndex(word => word.startsWith('-'))
  const command = resolveCommandPath(
    commands,
    firstOption === -1 ? rest : rest.slice(0, firstOption),
  )
  // Read with the command's own options: a value that looks like a flag stays a value.
  return command
    ? { command, words: canonicalWords(rest, { ...globals, ...command.options }, command) }
    : undefined
}

/**
 * A printed `opencove …` line in its one spelling: an option value that would read as an option
 * is joined to its option (`--title=--dry-run`), so the line reads the same word by word as the
 * parser reads it. Any other line, and a line already spelled that way, is returned as it is.
 */
export function canonicalLine(line: string, commands: readonly Command[]): string {
  const printed = printedCommand(line, commands)
  const written = printed && decodeShellWords(line)
  return printed && written && printed.words.length !== written.length - 1
    ? commandLine('opencove', ...printed.words)
    : line
}

/**
 * A line the strict decoder does not read (not built from `shellWord` words): the command is found
 * from its leading words and --dry-run is added at the end when no bare one is there.
 */
function lenientPreview(line: string, commands: readonly Command[]): string {
  const words: string[] = []
  for (const match of line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) {
    const bare = match[3]
    if (bare?.startsWith('-')) {
      break
    }
    words.push(match[1] ?? match[2] ?? bare)
  }
  if (words[0] !== 'opencove' || line.split(/\s+/).includes(`--${PREVIEW}`)) {
    return line
  }
  const command = resolveCommandPath(commands, words.slice(1))
  return command?.options?.[PREVIEW] ? `${line} --${PREVIEW}` : line
}

/**
 * What a refused preview may offer: the command as a preview when it can preview, the command as
 * it is when it only reads (or is not one of ours to judge), and nothing when it would write and
 * cannot preview.
 */
function asPreview(line: string, commands: readonly Command[]): string | undefined {
  const printed = printedCommand(line, commands)
  if (!printed) {
    return lenientPreview(line, commands)
  }
  const { command, words } = printed
  if (words.includes('--help') || words.includes('-h')) {
    return line
  }
  if (command.options?.[PREVIEW]) {
    return commandLine('opencove', ...previewWords(words))
  }
  return guessMayRun(command) ? line : undefined
}

/**
 * A preview stays a preview. When the refused command asked for one (in any spelling the parser
 * reads as true), every command the refusal offers is a preview or a read: one that can preview
 * carries --dry-run exactly once, and one that would write and cannot preview is not offered (the
 * CLI's own `next` and the Worker's, in details). Following an answer never writes what the
 * caller only asked to see. The error is changed in place: what it remembers about its details
 * stays with it.
 */
export function withPreviewNext(
  error: CliError,
  argv: readonly string[],
  commands: readonly Command[],
): CliError {
  if (flagValue(argv, PREVIEW) !== true) {
    return error
  }
  const preview = (list: readonly string[]) =>
    list.flatMap(line => {
      const offered = asPreview(line, commands)
      return offered === undefined ? [] : [offered]
    })
  if (error.next) {
    const next = preview(error.next)
    error.next = next.length ? next : undefined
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
