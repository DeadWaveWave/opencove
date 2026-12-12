import type { RenderSpec } from './command'
import { get } from './render'
import { outputPaths } from './projection'
import { aliasNote, contentField } from './fieldAliases'

const SHOWN_FIELDS = 12

/** What the returned rows do carry (at most 12 names), plus any alias of a missing field. */
export function rowFieldsAdvice(
  rows: readonly unknown[],
  missing: readonly string[],
  spec?: RenderSpec,
): string {
  const paths = outputPaths(rows)
  const declared = spec?.rawPaths ? undefined : spec?.fields
  const available = declared ? paths.filter(path => declared.includes(path)) : paths
  const shown = available.slice(0, SHOWN_FIELDS).join(', ') || 'none'
  const more = available.length > SHOWN_FIELDS ? ', …' : ''
  const alias = aliasNote(missing, available)
  return `Rows have: ${shown}${more}.${alias ? ` ${alias}` : ''}`
}

/**
 * A requested --fields name that no returned list row has (rows exist): one stderr notice that
 * names the fields rows do have. Node lists report per kind in nodeFieldNotice instead.
 */
export function listFieldNotice(
  value: unknown,
  options: Record<string, unknown>,
  spec?: RenderSpec,
): string | undefined {
  const listKey = spec?.listKey
  if (
    options.fields === undefined ||
    !listKey ||
    spec?.rawPaths ||
    ['node', 'nodes'].includes(listKey)
  ) {
    return undefined
  }
  const rows = get(value, listKey)
  if (!Array.isArray(rows) || rows.length === 0) {
    return undefined
  }
  const envelope = new Set([
    ...(spec?.projectedEnvelopeFields ?? []),
    ...Object.keys(spec?.envelopeFields ?? {}),
  ])
  const missing = String(options.fields)
    .split(',')
    .map(field => field.trim())
    .map(field => (field.startsWith(`${listKey}.`) ? field.slice(listKey.length + 1) : field))
    .filter(field => field && !envelope.has(field))
    .map(field => contentField(field, spec?.fields ?? []))
    .map(field => spec?.aliases?.[field] ?? field)
    .filter(field => rows.every(row => get(row, field) === undefined))
  return missing.length
    ? `Notice: no returned row has ${missing.join(', ')}. ${rowFieldsAdvice(rows, missing, spec)}`
    : undefined
}
