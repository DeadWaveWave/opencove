import type { CanvasNodeSummaryDto } from '../../../shared/contracts/dto/nodeControl'

/** Kinds `search --kind` accepts: every readable node kind, plus Spaces. */
export const SEARCH_KINDS = [
  'note',
  'task',
  'website',
  'agent',
  'terminal',
  'plugin',
  'document',
  'folder',
  'image',
  'role',
  'space',
] as const

/**
 * The searchable fields of a node, in ranking order for the best field (title first). Add a field
 * here and it is searched, reported in `searched.fields` and typed in `SearchMatch.field`.
 */
const NODE_FIELDS = [
  { field: 'title', read: node => node.title },
  { field: 'text', read: (node, noteTexts) => noteTexts.get(node.id) },
  { field: 'requirement', read: node => node.data?.requirement },
  {
    field: 'tags',
    read: node => (node.data?.tags?.length ? node.data.tags.join(', ') : undefined),
  },
  { field: 'url', read: node => node.data?.url },
  { field: 'command', read: node => node.terminal?.command ?? undefined },
  // Document and folder nodes: an absolute path, or the file URI the app stores.
  { field: 'path', read: node => dataString(node, 'path') ?? dataString(node, 'uri') },
] as const satisfies readonly {
  field: string
  read(node: CanvasNodeSummaryDto, noteTexts: ReadonlyMap<string, string>): string | undefined
}[]

type NodeField = (typeof NODE_FIELDS)[number]['field']

/** Every field a search reads, Space names last. */
export const SEARCHED_FIELDS: readonly string[] = [...NODE_FIELDS.map(item => item.field), 'name']

export interface SearchMatch {
  type: 'node' | 'space'
  id: string
  kind?: string
  title: string
  /** The Space that contains the match (a Space's parent); null on the root canvas. */
  spaceId: string | null
  spaceName: string | null
  field: NodeField | 'name'
  snippet: string
  /** The query terms this match contains; omitted when it contains every term. */
  terms?: string[]
}

export interface SearchSpace {
  id: string
  name: string
  parentSpaceId?: string | null
}

export interface SearchInput {
  query: string
  spaces: SearchSpace[]
  nodes: CanvasNodeSummaryDto[]
  /** Body text by node id (notes); nodes without an entry are matched by their other fields. */
  noteTexts: ReadonlyMap<string, string>
  kinds?: readonly string[]
  /** Keep only this Space's contents and its descendant Spaces. */
  spaceId?: string
}

export interface SearchOutcome {
  /** The terms the query was read as (lower case). */
  terms: string[]
  /** How many matches contain every term. */
  fullMatches: number
  matches: SearchMatch[]
  total: number
  truncated: false
}

function dataString(node: CanvasNodeSummaryDto, key: string): string | undefined {
  const value = (node.data as Record<string, unknown> | undefined)?.[key]
  return typeof value === 'string' ? value : undefined
}

const STOP_WORDS = new Set(
  'a an the of for to in on and or is are was were my i me about with where what did'.split(' '),
)
const EDGE_PUNCTUATION = /^\p{P}+|\p{P}+$/gu
const TOKENS = /"([^"]*)"|“([^”]*)”|(\S+)/gu

function collapse(value: string): string {
  return value.replace(/\s+/gu, ' ').trim().toLowerCase()
}

/**
 * Reads a query as words: whitespace splits, a quoted phrase is one term, text without spaces (CJK)
 * is one substring term. Short words and stop words are dropped unless nothing else remains.
 */
export function parseSearchQuery(query: string): { terms: string[]; phrase: string } {
  const found: { term: string; quoted: boolean }[] = []
  for (const match of query.matchAll(TOKENS)) {
    const quoted = match[1] ?? match[2]
    const term =
      quoted !== undefined ? collapse(quoted) : collapse(match[3]!.replace(EDGE_PUNCTUATION, ''))
    if (term && !found.some(item => item.term === term)) {
      found.push({ term, quoted: quoted !== undefined })
    }
  }
  const meaningful = found.filter(
    item => item.quoted || (Array.from(item.term).length >= 2 && !STOP_WORDS.has(item.term)),
  )
  const terms = (meaningful.length ? meaningful : found).map(item => item.term)
  const phrase = collapse(query.replace(/["“”]/gu, ''))
  return { terms: terms.length ? terms : [phrase], phrase }
}

const SNIPPET_CHARS = 80

function oneLine(value: string): string {
  return value
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
}

function indexOf(lower: readonly string[], needle: readonly string[]): number {
  for (let i = 0; i + needle.length <= lower.length; i++) {
    if (needle.every((char, offset) => lower[i + offset] === char)) {
      return i
    }
  }
  return -1
}

/** At most 80 characters of one-line text around the earliest case-insensitive match of a term. */
export function snippetAround(value: string, terms: string | readonly string[]): string {
  const chars = Array.from(oneLine(value))
  if (chars.length <= SNIPPET_CHARS) {
    return chars.join('')
  }
  const lower = chars.map(char => char.toLowerCase())
  let at = 0
  let width = 0
  let best = Infinity
  for (const term of typeof terms === 'string' ? [terms] : terms) {
    const needle = Array.from(oneLine(term).toLowerCase())
    const index = needle.length ? indexOf(lower, needle) : -1
    if (index >= 0 && index < best) {
      best = index
      at = index
      width = needle.length
    }
  }
  const room = SNIPPET_CHARS - 2
  let start = Math.max(0, at - Math.floor((room - width) / 2))
  start = Math.min(start, chars.length - room)
  const end = Math.min(chars.length, start + room)
  return `${start > 0 ? '…' : ''}${chars.slice(start, end).join('')}${end < chars.length ? '…' : ''}`
}

/** A Space and every Space nested in it, by ID. */
export function spaceSubtree(spaces: readonly SearchSpace[], rootId: string): Set<string> {
  const found = new Set([rootId])
  let grew = true
  while (grew) {
    grew = false
    for (const space of spaces) {
      if (space.parentSpaceId && found.has(space.parentSpaceId) && !found.has(space.id)) {
        found.add(space.id)
        grew = true
      }
    }
  }
  return found
}

interface Candidate {
  match: SearchMatch
  matched: number
  titleHit: boolean
  phraseHit: boolean
}

/** Scores one entity's fields against the terms; undefined when no field contains any term. */
function score(
  fields: readonly (readonly [SearchMatch['field'], string | undefined])[],
  terms: readonly string[],
  phrase: string,
): Omit<Candidate, 'match'> & { field: SearchMatch['field']; snippet: string; terms: string[] } {
  const matched = new Set<string>()
  let best: { field: SearchMatch['field']; value: string; hits: string[] } | undefined
  let titleHit = false
  let phraseHit = false
  for (const [field, value] of fields) {
    if (value === undefined) {
      continue
    }
    const lower = value.toLowerCase()
    const hits = terms.filter(term => lower.includes(term))
    if (!hits.length) {
      continue
    }
    hits.forEach(term => matched.add(term))
    titleHit ||= field === 'title' || field === 'name'
    const hasPhrase = terms.length > 1 && collapse(lower).includes(phrase)
    phraseHit ||= hasPhrase
    if (!best || hits.length > best.hits.length) {
      best = { field, value, hits: hasPhrase ? [phrase, ...hits] : hits }
    }
  }
  const ordered = terms.filter(term => matched.has(term))
  return {
    matched: ordered.length,
    titleHit,
    phraseHit,
    field: best?.field ?? 'title',
    snippet: best ? snippetAround(best.value, best.hits) : '',
    terms: ordered,
  }
}

const byTitle = (a: string, b: string) => {
  const [x, y] = [a.toLowerCase(), b.toLowerCase()]
  return x < y ? -1 : x > y ? 1 : 0
}

/**
 * Word search: an entity matches when any field contains any term. Ranked by distinct terms
 * matched, then title/name hits, then the full phrase, then title; the sort is stable.
 */
export function searchCanvas(input: SearchInput): SearchOutcome {
  const { terms, phrase } = parseSearchQuery(input.query)
  const wants = (kind: string) => !input.kinds?.length || input.kinds.includes(kind)
  const names = new Map(input.spaces.map(space => [space.id, space.name]))
  const inScope = input.spaceId ? spaceSubtree(input.spaces, input.spaceId) : undefined
  const location = (spaceId: string | null | undefined) => {
    const id = spaceId && names.has(spaceId) ? spaceId : null
    return { spaceId: id, spaceName: id ? (names.get(id) ?? null) : null }
  }
  const candidates: Candidate[] = []
  const add = (
    base: Omit<SearchMatch, 'field' | 'snippet' | 'terms'>,
    fields: readonly (readonly [SearchMatch['field'], string | undefined])[],
  ) => {
    const scored = score(fields, terms, phrase)
    if (!scored.matched) {
      return
    }
    const partial = scored.matched < terms.length
    candidates.push({
      match: {
        ...base,
        field: scored.field,
        snippet: scored.snippet,
        ...(partial ? { terms: scored.terms } : {}),
      },
      matched: scored.matched,
      titleHit: scored.titleHit,
      phraseHit: scored.phraseHit,
    })
  }
  if (wants('space')) {
    for (const space of input.spaces) {
      if (inScope && (space.id === input.spaceId || !inScope.has(space.id))) {
        continue
      }
      add({ type: 'space', id: space.id, title: space.name, ...location(space.parentSpaceId) }, [
        ['name', space.name],
      ])
    }
  }
  for (const node of input.nodes) {
    if (!wants(node.kind) || (inScope && !(node.spaceId && inScope.has(node.spaceId)))) {
      continue
    }
    add(
      { type: 'node', id: node.id, kind: node.kind, title: node.title, ...location(node.spaceId) },
      NODE_FIELDS.map(item => [item.field, item.read(node, input.noteTexts)] as const),
    )
  }
  candidates.sort(
    (a, b) =>
      b.matched - a.matched ||
      Number(b.titleHit) - Number(a.titleHit) ||
      Number(b.phraseHit) - Number(a.phraseHit) ||
      byTitle(a.match.title, b.match.title),
  )
  const matches = candidates.map(candidate => candidate.match)
  return {
    terms,
    fullMatches: candidates.filter(candidate => candidate.matched === terms.length).length,
    matches,
    total: matches.length,
    truncated: false,
  }
}
