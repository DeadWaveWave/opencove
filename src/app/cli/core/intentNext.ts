import { globals, parse } from './args'
import type { Command } from './command'
import { commandWrites } from './commandWrites'
import type { CliError } from './errors'
import type { CliIo } from './io'
import { printedCommand } from './previewNext'
import { commandLine } from './shellWord'
import { previewWords } from './wordEdits'

/** Where a command looks for its targets and which kinds it takes. */
const INTENT_KEYS = ['project', 'space', 'space-name', 'root-canvas', 'kind'] as const

/** The command the caller ran, as the parser read it. */
export interface CallerIntent {
  command: Command
  /** The options the caller wrote, with the values as written. */
  typed: Readonly<Record<string, unknown>>
  /** The same options now: selectors already resolved hold their IDs. */
  current: Readonly<Record<string, unknown>>
}

/** A value as one comparable text: a list in any order, repeated or comma-separated. */
function text(value: unknown): string {
  return value === undefined
    ? ''
    : [value]
        .flat()
        .flatMap(item => String(item).split(','))
        .map(item => item.trim())
        .sort()
        .join(',')
}

/**
 * What the caller's own command may be offered as. A `next` that repeats the caller's command and
 * would write keeps where the caller said to look and which kinds they named: each of those
 * options has the caller's value, the ID it resolved to, or one of the candidates the answer
 * lists for it. A line that drops or changes one would write somewhere the caller did not name,
 * so it is offered as a preview, or not at all when the command cannot preview. Reads, previews
 * and other commands pass as they are.
 */
function keeping(
  line: string,
  intent: CallerIntent,
  commands: readonly Command[],
  env: CliIo['env'],
  candidates: ReadonlySet<string>,
): string | undefined {
  const printed = printedCommand(line, commands)
  if (!printed || printed.command !== intent.command || !commandWrites(printed.command)) {
    return line
  }
  const { command, words } = printed
  let values: Record<string, unknown>
  try {
    values = parse([...words], { ...globals, ...command.options }, [...command.path], command, env)
      .values as Record<string, unknown>
  } catch {
    // A line the parser refuses is answered by the check every `next` goes through.
    return line
  }
  if (values.help === true || values['dry-run'] === true) {
    return line
  }
  const kept = INTENT_KEYS.every(key => {
    const offered = text(values[key])
    return (
      offered === text(intent.typed[key]) ||
      offered === text(intent.current[key]) ||
      (offered !== '' && candidates.has(offered))
    )
  })
  if (kept) {
    return line
  }
  return command.options?.['dry-run'] ? commandLine('opencove', ...previewWords(words)) : undefined
}

/** The lines an answer may offer for this caller's command; see `keeping`. */
export function intentKept(
  lines: readonly string[],
  intent: CallerIntent | undefined,
  commands: readonly Command[],
  env: CliIo['env'],
  candidates: ReadonlySet<string> = new Set(),
): string[] {
  if (!intent) {
    return [...lines]
  }
  return [
    ...new Set(
      lines.flatMap(line => {
        const offered = keeping(line, intent, commands, env, candidates)
        return offered === undefined ? [] : [offered]
      }),
    ),
  ]
}

/** The IDs an answer lists as candidates for the selector it could not settle. */
function candidateIds(details: unknown): Set<string> {
  const listed = (details as { candidates?: unknown } | undefined)?.candidates
  return new Set(
    Array.isArray(listed)
      ? listed.flatMap(item => {
          const id = (item as { id?: unknown } | null)?.id
          return typeof id === 'string' ? [id] : []
        })
      : [],
  )
}

/**
 * A refusal's `next` (the CLI's own and the Worker's, in details) keeps the caller's intent. The
 * error is changed in place: what it remembers about its details stays with it.
 */
export function withIntentNext(
  error: CliError,
  intent: CallerIntent | undefined,
  commands: readonly Command[],
  env: CliIo['env'],
): CliError {
  if (!intent) {
    return error
  }
  const candidates = candidateIds(error.details)
  if (error.next) {
    const next = intentKept(error.next, intent, commands, env, candidates)
    error.next = next.length ? next : undefined
  }
  const details = error.details
  if (details && typeof details === 'object' && !Array.isArray(details)) {
    const record = details as { next?: unknown }
    if (Array.isArray(record.next) && record.next.every(item => typeof item === 'string')) {
      record.next = intentKept(record.next as string[], intent, commands, env, candidates)
    }
  }
  return error
}

/** A result's own `next` list under the same rule; any other value is returned as it is. */
export function resultIntentNext<T>(
  value: T,
  intent: CallerIntent | undefined,
  commands: readonly Command[],
  env: CliIo['env'],
): T {
  if (!intent || !value || typeof value !== 'object' || Array.isArray(value)) {
    return value
  }
  const next = (value as { next?: unknown }).next
  if (!Array.isArray(next) || !next.every(item => typeof item === 'string')) {
    return value
  }
  const kept = intentKept(next as string[], intent, commands, env)
  const { next: _dropped, ...rest } = value as Record<string, unknown>
  return (kept.length ? { ...value, next: kept } : rest) as T
}
