import type { Command } from './command'
import { quotedText } from './visibleText'

/** The commands that take --dry-run: each gets the dry-run presentation below. */
export function takesDryRun(command: Pick<Command, 'options'>): boolean {
  return command.options?.['dry-run']?.type === 'boolean'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** At most this many targets are named; above it the sentence gives the count. */
const NAMED_TARGETS = 3

/** `note "Daily", task "Fix login"` when every target the run would change has a kind and title. */
function namedTargets(record: Record<string, unknown>, changed: number): string | undefined {
  const rows = Array.isArray(record.results) ? record.results.filter(isRecord) : []
  const names = rows
    .filter(row => row.changed === true || (row.changed === undefined && row.ok === true))
    .map(row => row.node)
    .filter(isRecord)
    .filter(node => typeof node.kind === 'string' && typeof node.title === 'string' && node.title)
    .map(node => `${String(node.kind)} ${quotedText(String(node.title))}`)
  return changed >= 1 && changed <= NAMED_TARGETS && names.length === changed
    ? names.join(', ')
    : undefined
}

/** `note "Docs"`, `Space "Review"`: how a sentence names one thing by its title. */
export function thingName(item: Record<string, unknown>): string | undefined {
  const title = typeof item.title === 'string' && item.title ? item.title : undefined
  const name = typeof item.name === 'string' && item.name ? item.name : undefined
  if (item.kind === 'space' || (!title && name)) {
    const label = name ?? title
    return label ? `Space ${quotedText(label)}` : undefined
  }
  return title
    ? `${typeof item.kind === 'string' ? `${item.kind} ` : ''}${quotedText(title)}`
    : undefined
}

/** Up to 3 names, then "and N more". */
export function namesList(names: string[]): string {
  const shown = names.slice(0, NAMED_TARGETS).join(', ')
  return names.length > NAMED_TARGETS ? `${shown} and ${names.length - NAMED_TARGETS} more` : shown
}

/** The one thing a single-target result names: its node, or the Space it creates or changes. */
function resultSubject(record: Record<string, unknown>): string | undefined {
  for (const key of ['node', 'childSpace', 'space', 'project'] as const) {
    const item = record[key]
    if (isRecord(item)) {
      const named = key === 'node' ? thingName(item) : thingName({ ...item, kind: 'space' })
      if (named) {
        return key === 'project' ? named.replace(/^Space/, 'project') : named
      }
    }
  }
  return undefined
}

/** The thing a command acts on, from its path, when the result names none: "the node". */
function pathSubject(path: readonly string[] | undefined): string {
  const noun = path?.[0] ?? 'target'
  return `the ${noun === 'space' ? 'Space' : noun}`
}

/** What `changed` says the real run would do, when the command gives no clause of its own. */
function genericClause(value: unknown, verb: string | undefined, path?: readonly string[]): string {
  const record = isRecord(value) ? value : {}
  const { changed, failed } = record
  const refused =
    typeof failed === 'number' && failed > 0
      ? `; ${failed} ${failed === 1 ? 'target' : 'targets'} would fail`
      : ''
  const named = typeof changed === 'number' && verb ? namedTargets(record, changed) : undefined
  if (named) {
    return `would ${verb} ${named}${refused}`
  }
  if (typeof changed === 'number') {
    return `would change ${changed} ${changed === 1 ? 'target' : 'targets'}${refused}`
  }
  if (changed === false) {
    return 'would change nothing'
  }
  // Never "the change shown": name what the run would act on, from the result or the command.
  const noun = pathSubject(path).slice('the '.length)
  const flatName =
    typeof record.name === 'string' && record.name
      ? `${noun} ${quotedText(record.name)}`
      : undefined
  const subject = resultSubject(record) ?? flatName ?? pathSubject(path)
  return `would ${verb ?? 'change'} ${subject}${refused}`
}

/** `and would move "Docs" aside` when the real run would push neighbours out of the way. */
function pushedClause(value: unknown): string {
  const pushed = isRecord(value) && Array.isArray(value.pushed) ? value.pushed.filter(isRecord) : []
  const names = pushed.map(item =>
    thingName({ ...item, kind: item.kind === 'space' ? 'space' : undefined }),
  )
  const known = names.filter((name): name is string => !!name)
  return known.length ? ` and would move ${namesList(known)} aside` : ''
}

/**
 * A dry run is impossible to read as a write: the printed result starts with `dryRun: true`, and
 * stderr carries one sentence `Dry run: <what the real run would do>. Nothing was changed.`. The
 * output path applies it to every command that takes --dry-run, so a new one cannot miss it.
 */
export function presentDryRun(
  command: Pick<Command, 'dryRunClause' | 'dryRunVerb'> & { path?: readonly string[] },
  value: unknown,
  options: Readonly<Record<string, unknown>> = {},
): { value: unknown; sentence: string } {
  // The real run refuses a selection holding the caller's own node unless --including-self.
  const refused =
    isRecord(value) && value.requiresIncludingSelf === true && options['including-self'] !== true
  const clause = refused
    ? 'the real run would be refused: it includes your own node, which needs --including-self'
    : (
        command.dryRunClause?.(value) ??
        genericClause(value, command.dryRunVerb ?? command.path?.at(-1), command.path)
      ).replace(/\.$/, '') + pushedClause(value)
  const sentence = `Dry run: ${clause}. Nothing was changed.`
  if (!isRecord(value)) {
    return { value, sentence }
  }
  const { dryRun: _dryRun, ...rest } = value
  return { value: { dryRun: true, ...rest }, sentence }
}
