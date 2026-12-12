import type { RenderSpec } from './command'
import { displayWidth, padEndDisplay } from './displayWidth'
import { visibleText } from './visibleText'
import { limitOutput } from './listOutput'
import { usage } from './errors'
import { hasPath, outputPaths, project } from './projection'
import { aliasNote, contentField, fieldCorrection, rowFieldPath } from './fieldAliases'
import { opencoveLine, correcting } from './choiceCorrections'
import { validateOutputForm, type OutputFormCommand } from './outputForms'

function ownValue<T>(dictionary: Record<string, T> | undefined, key: string): T | undefined {
  return dictionary && Object.hasOwn(dictionary, key) ? dictionary[key] : undefined
}

/** Reuse dedicated item contracts while preserving generic query output paths. */
export function rawRenderSpec(spec?: RenderSpec): RenderSpec {
  const itemKey = spec?.listKey ?? spec?.itemKey
  const aliases = Object.fromEntries(
    (spec?.fields ?? []).map(field => [
      field,
      ownValue(spec?.envelopeFields, field) ??
        (spec?.projectedEnvelopeFields?.includes(field)
          ? field
          : itemKey
            ? `${itemKey}.${field}`
            : field),
    ]),
  )
  return {
    rawPaths: true,
    aliases,
    declaredRawPaths: [...Object.values(aliases), ...(spec?.itemAtRoot ? (spec.fields ?? []) : [])],
    rawItemKey: itemKey,
    fieldHints: spec?.fieldHints,
  }
}
export function get(value: unknown, key: string): unknown {
  return key
    .split('.')
    .reduce<unknown>(
      (v, k) =>
        v && typeof v === 'object' && Object.hasOwn(v, k)
          ? (v as Record<string, unknown>)[k]
          : undefined,
      value,
    )
}
/** The caller's command with each unknown field replaced by its correction, when all have one. */
function correctedFieldsCommand(
  argv: readonly string[] | undefined,
  corrections: ReadonlyMap<string, string | undefined>,
): string[] | undefined {
  const at = argv?.findIndex(arg => arg === '--fields' || arg.startsWith('--fields=')) ?? -1
  if (!argv || at === -1 || [...corrections.values()].some(value => value === undefined)) {
    return undefined
  }
  const inline = argv[at] !== '--fields'
  const value = inline ? argv[at].slice('--fields='.length) : argv[at + 1]
  if (value === undefined) {
    return undefined
  }
  const fixed = value
    .split(',')
    .map(field => corrections.get(field.trim()) ?? field.trim())
    .join(',')
  const words = [...argv]
  words.splice(at, inline ? 1 : 2, ...(inline ? [`--fields=${fixed}`] : ['--fields', fixed]))
  return words
}
/**
 * The top-level keys an item or list result carries beside its item. --fields always keeps the
 * envelope, so naming one of these selects nothing more, and it is not an unknown field.
 */
export const ENVELOPE_KEYS: ReadonlySet<string> = new Set([
  'changed',
  'revision',
  'warnings',
  'previous',
  'notice',
  'total',
  'narrow',
  'truncated',
  'dryRun',
  'pushed',
  'placement',
])
function selectedFields(
  options: Record<string, unknown>,
  spec: RenderSpec,
  argv?: readonly string[],
): string[] | undefined {
  if (options.fields === undefined) {
    return spec.defaultFields
  }
  let requested = String(options.fields)
    .split(',')
    .map(key => key.trim())
  if (requested.some(key => key.split('.').some(part => /^-?\d+$/.test(part)))) {
    usage(
      'Numeric field segments are not supported. Use item fields such as nodes.id to select id from every array element; arrays remain arrays.',
    )
  }
  if (spec.rawPaths) {
    return requested
  }
  if (!spec.fields) {
    usage('--fields is unavailable for this command. Available fields: none', spec.unavailable)
  }
  const itemKey = spec.listKey ?? spec.itemKey
  const envelopeKey = (key: string) =>
    Boolean(itemKey) && ENVELOPE_KEYS.has(key) && !spec.fields!.includes(key)
  const keys = requested
    .filter(key => !envelopeKey(key))
    .map(key => {
      const relative =
        itemKey && key.startsWith(itemKey + '.') ? key.slice(itemKey.length + 1) : key
      return contentField(relative, spec.fields!)
    })
  requested = requested.filter(key => !envelopeKey(key))
  const unknown = keys.filter(key => !spec.fields!.includes(key))
  if (unknown.length) {
    // Keyed by the words as typed, so the corrected command keeps every other field as written.
    const corrections = new Map(
      requested
        .filter((_, i) => !spec.fields!.includes(keys[i]))
        .map((typed, i) => [typed, fieldCorrection(unknown[i], spec.fields!)]),
    )
    const named = [...corrections].flatMap(([typed, field]) =>
      field ? [`"${typed}" is "${field}" here`] : [],
    )
    const next = correctedFieldsCommand(argv, corrections)
    correcting(next && named.length ? { words: next, note: named.join('; ') } : undefined, () =>
      usage(
        `Unknown fields: ${unknown.join(', ')}. Available fields: ${spec.fields!.join(', ')}`,
        unknown.map(key => ownValue(spec.fieldHints, key)).find(Boolean) ??
          (named.length ? `${named.join('; ')}.` : aliasNote(unknown, spec.fields!)),
        next && [opencoveLine(next)],
      ),
    )
  }
  return keys.map(key => ownValue(spec.aliases, key) ?? key)
}
export function validateRenderOptions(
  options: Record<string, unknown>,
  spec: RenderSpec = {},
  argv?: readonly string[],
  command?: OutputFormCommand,
) {
  validateOutputForm(options, spec, argv, command)
  selectedFields(options, spec, argv)
}
export function render(value: unknown, options: Record<string, unknown>, spec: RenderSpec = {}) {
  validateRenderOptions(options, spec)
  let keys = selectedFields(options, spec)
  const itemKey =
    spec.itemAtRoot && spec.itemKey && get(value, spec.itemKey) === undefined
      ? undefined
      : (spec.listKey ?? spec.itemKey)
  const list = itemKey ? get(value, itemKey) : value
  const isList = !!spec.listKey || spec.list
  // A command may say which rows its table shows (e.g. two lists of the result, merged).
  const tableRows = options.output === 'table' ? spec.tableRows?.(value) : undefined
  const rows = (tableRows ?? (isList ? (Array.isArray(list) ? list : []) : [list])).map(row => {
    if (!spec.envelopeFields) {
      return row
    }
    return {
      ...Object.fromEntries(
        Object.entries(spec.envelopeFields).map(([field, path]) => [field, get(value, path)]),
      ),
      ...(row as object),
    }
  })
  if (keys && spec.rawPaths) {
    const declared = spec.declaredRawPaths ?? []
    const valid = (key: string) => declared.includes(key) || hasPath(value, key.split('.'))
    // A real raw path wins over a colliding item alias, preserving existing callers.
    const resolved = keys.map(key => (valid(key) ? key : (ownValue(spec.aliases, key) ?? key)))
    const unknown = keys.filter((key, i) => !key || !valid(resolved[i]))
    if (unknown.length) {
      const available = [...new Set([...declared, ...outputPaths(value)])]
      const relative = unknown.filter(
        key => spec.rawItemKey && !key.startsWith(spec.rawItemKey + '.'),
      )
      const example = Object.values(spec.aliases ?? {})[0]
      const hint = unknown
        .map(key =>
          ownValue(
            spec.fieldHints,
            spec.rawItemKey && key.startsWith(spec.rawItemKey + '.')
              ? key.slice(spec.rawItemKey.length + 1)
              : key,
          ),
        )
        .find(Boolean)
      usage(
        `Unknown output paths: ${unknown.join(', ')}. Available raw paths: ${available.join(', ') || 'none'}`,
        hint ??
          (relative.length
            ? `Item-relative paths use the ${spec.rawItemKey} prefix (for example, ${example}); check ${relative.map(key => JSON.stringify(`${spec.rawItemKey}.${key}`)).join(', ')} against the available raw paths.`
            : undefined),
      )
    }
    keys = resolved
  }
  // Node rows answer a field they lack with their own data.<field> (a task's status), in JSON and
  // in a table alike.
  const declared = !spec.rawPaths && ['node', 'nodes'].includes(itemKey ?? '') ? spec.fields : []
  if (keys) {
    const envelopeFields = new Set(spec.projectedEnvelopeFields ?? [])
    const envelopeKeys = keys.filter(key => envelopeFields.has(key))
    const itemKeys = keys.filter(key => !envelopeFields.has(key))
    const projected = rows.map(row =>
      project(
        row,
        itemKeys.map(key => rowFieldPath(row, key, declared ?? []).split('.')),
      ),
    )
    const narrowed = isList ? projected : projected[0]
    if (itemKey) {
      const envelope = { ...(value as Record<string, unknown>) }
      for (const field of envelopeFields) {
        delete envelope[field.split('.')[0]]
      }
      value = {
        ...envelope,
        ...(project(
          value,
          envelopeKeys.map(key => key.split('.')),
        ) as object),
        [itemKey]: narrowed,
      }
    } else {
      value = narrowed
    }
  }
  if (options.output === 'table') {
    const columns =
      options.fields !== undefined ? keys! : (spec.tableColumns?.(value) ?? spec.columns!)
    const cells = [
      columns.map(column => column.toUpperCase()),
      ...rows.slice(0, Number(options.limit) > 0 ? Number(options.limit) : undefined).map(row =>
        columns.map(key => {
          // Cells are data: escaped so no title drives the terminal or starts a row.
          const computed = spec.tableCell?.(key, row)
          if (computed !== undefined) {
            return visibleText(computed)
          }
          const paths = ownValue(spec.tableFields, key) ?? [rowFieldPath(row, key, declared ?? [])]
          const v = paths
            .map(path => get(row, path))
            .find(item => item !== undefined && item !== null)
          return visibleText(
            v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v),
          )
        }),
      ),
    ]
    const widths = columns.map((_, i) => Math.max(...cells.map(row => displayWidth(row[i]))))
    const footer = spec.tableFooter?.(value, rows.length)
    return (
      cells
        .map(row =>
          row
            .map((cell, i) => padEndDisplay(cell, widths[i]))
            .join('  ')
            .trimEnd(),
        )
        .join('\n') +
      '\n' +
      (footer ? footer + '\n' : '')
    )
  }
  // JSON escapes C0 controls itself; the rest (C1, bidi, U+2028/9) get the same `\u` escapes, so
  // the bytes cannot reorder or drive a terminal and still parse to the same value.
  return (
    visibleText(
      JSON.stringify(
        limitOutput(value ?? null, options.limit, spec.defaultLimit ? spec.listKey : undefined),
        null,
        options.pretty ? 2 : undefined,
      ),
      { keepLines: true },
    ) + '\n'
  )
}
