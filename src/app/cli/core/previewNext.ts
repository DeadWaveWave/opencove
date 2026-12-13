import { decodeShellWords } from '../../../shared/utils/shellCommand'
import type { Command } from './command'
import { guessMayRun, resolveCommandPath } from './commandResolution'
import type { CliError } from './errors'
import { setOption } from './selectorMisses'
import { commandLine } from './shellWord'

const PREVIEW = 'dry-run'

/**
 * A boolean option as the parser reads the caller's words, in every spelling it accepts
 * (`--x`, `--x=true|false`, `--x true|false`, `--no-x`): undefined when the option is absent,
 * false when any spelling turns it off.
 */
export function flagValue(words: readonly string[], option: string): boolean | undefined {
  const flag = `--${option}`
  let on = false
  let off = false
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index]
    if (word === '--') {
      break
    }
    if (word === `--no-${option}` || word === `${flag}=false`) {
      off = true
    } else if (word === `${flag}=true`) {
      on = true
    } else if (word === flag) {
      const next = words[index + 1]
      if (next === 'false') {
        off = true
      } else {
        on = true
      }
    }
  }
  return off ? false : on ? true : undefined
}

/**
 * The words as a preview: every spelling of --dry-run replaced by one, before a `--`. Words that
 * already carry the one plain --dry-run are returned as they are, in the caller's order.
 */
export function previewWords(words: readonly string[]): string[] {
  const end = words.indexOf('--')
  const options = end === -1 ? words : words.slice(0, end)
  const spelled = options.flatMap((word, index) =>
    new RegExp(`^--(no-)?${PREVIEW}(=|$)`).test(word) ? [index] : [],
  )
  if (
    spelled.length === 1 &&
    options[spelled[0]] === `--${PREVIEW}` &&
    !['true', 'false'].includes(options[spelled[0] + 1] ?? '')
  ) {
    return [...words]
  }
  const preview = [...words]
  setOption(preview, PREVIEW, null, true)
  const separator = preview.indexOf('--')
  preview.splice(separator === -1 ? preview.length : separator, 0, `--${PREVIEW}`)
  return preview
}

/** The command a printed `opencove …` line runs, with its words; undefined for any other line. */
function printedCommand(line: string, commands: readonly Command[]) {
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
  return command ? { command, words: rest } : undefined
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
