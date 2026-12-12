import { hasPath } from './projection'

/** Field names agents carry over from another list, and what the same thing is called there. */
const KNOWN_ALIASES: Readonly<Record<string, readonly string[]>> = {
  id: ['nodeId', 'sessionId'],
  nodeId: ['id'],
  name: ['title'],
  title: ['name'],
  state: ['status', 'data.status'],
  status: ['state', 'data.status'],
  text: ['preview', 'data.preview', 'data.text'],
  space: ['spaceId'],
  spaceId: ['space'],
}

function aliasOf(field: string, available: readonly string[]): string | undefined {
  // A kind's content lives under data.: `url` is `data.url`. Never the reverse: top-level
  // status is an agent's lifecycle, data.status a task's.
  const candidates = [
    ...(Object.hasOwn(KNOWN_ALIASES, field) ? KNOWN_ALIASES[field] : []),
    `data.${field}`,
  ]
  return candidates.find(candidate => candidate !== field && available.includes(candidate))
}

/** `"id" is "nodeId" here.` for each requested name that is a known alias of an available field. */
export function aliasNote(requested: readonly string[], available: readonly string[]) {
  const pairs = requested.flatMap(field => {
    const alias = aliasOf(field, available)
    return alias ? [`"${field}" is "${alias}" here`] : []
  })
  return pairs.length ? `${pairs.join('; ')}.` : undefined
}

/** A kind's content may be named without `data.`: `text` selects `data.text` where only that is declared. */
export function contentField(field: string, declared: readonly string[]): string {
  const content = `data.${field}`
  return !declared.includes(field) && declared.includes(content) ? content : field
}

/**
 * A node row that lacks a requested top-level field answers with its own declared `data.<field>`
 * (a task's `status` is `data.status`); a row that has the field keeps it, whatever its data holds.
 */
export function rowFieldPath(row: unknown, field: string, declared: readonly string[]): string {
  const content = `data.${field}`
  return !field.includes('.') &&
    declared.includes(content) &&
    !hasPath(row, [field]) &&
    hasPath(row, ['data', field])
    ? content
    : field
}
