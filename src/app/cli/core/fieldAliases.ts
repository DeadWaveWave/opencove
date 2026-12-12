import { hasPath } from './projection'
import { editDistance } from './suggestions'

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

/** Names agents try for a read field (the write flag is --color; the field is labelColor). */
const FIELD_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  color: ['labelColor'],
  colour: ['labelColor'],
  status: ['data.status'],
  text: ['data.text'],
  name: ['title'],
  space: ['spaceName'],
}

/** The field nearest to a misspelling, when exactly one is near enough. */
function nearestField(field: string, available: readonly string[]): string | undefined {
  // Short words are close to many fields ("space" is two letters from "state").
  const limit = field.length <= 5 ? 1 : 2
  const scored = available.map(candidate => ({
    candidate,
    distance: Math.min(
      editDistance(field, candidate),
      candidate.startsWith('data.') ? editDistance(field, candidate.slice(5)) : Infinity,
    ),
  }))
  const best = Math.min(...scored.map(item => item.distance))
  const nearest = scored.filter(item => item.distance === best)
  return best <= limit && nearest.length === 1 ? nearest[0].candidate : undefined
}

/**
 * The one available field an unknown name most likely means: a synonym or alias that this row
 * shape has, else the nearest spelling. Used for a `next`, never to answer silently.
 */
/** A field name without dots, case, `_` or `-`: `nodeId`, `node.id` and `node_id` are one name. */
const spelling = (field: string) => field.toLowerCase().replace(/[._-]/g, '')

export function fieldCorrection(field: string, available: readonly string[]): string | undefined {
  const same = available.filter(candidate => spelling(candidate) === spelling(field))
  if (same.length === 1) {
    return same[0]
  }
  const synonym = (Object.hasOwn(FIELD_SYNONYMS, field) ? FIELD_SYNONYMS[field] : []).find(
    candidate => available.includes(candidate),
  )
  const known = Object.hasOwn(FIELD_SYNONYMS, field) || Object.hasOwn(KNOWN_ALIASES, field)
  // A known name whose meaning this row lacks is not a misspelling of another field.
  return (
    synonym ?? aliasOf(field, available) ?? (known ? undefined : nearestField(field, available))
  )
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
