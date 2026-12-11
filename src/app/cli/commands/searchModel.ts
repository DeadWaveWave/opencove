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

export interface SearchMatch {
  type: 'node' | 'space'
  id: string
  kind?: string
  title: string
  /** The Space that contains the match (a Space's parent); null on the root canvas. */
  spaceId: string | null
  spaceName: string | null
  field: 'title' | 'name' | 'text' | 'requirement' | 'tags' | 'url' | 'command'
  snippet: string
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

const SNIPPET_CHARS = 80

function oneLine(value: string): string {
  return value
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
}

/** At most 80 characters of one-line text around the first case-insensitive match. */
export function snippetAround(value: string, query: string): string {
  const chars = Array.from(oneLine(value))
  if (chars.length <= SNIPPET_CHARS) {
    return chars.join('')
  }
  const lower = chars.map(char => char.toLowerCase())
  const needle = Array.from(query.toLowerCase())
  let at = 0
  for (let i = 0; i + needle.length <= lower.length; i++) {
    if (needle.every((char, offset) => lower[i + offset] === char)) {
      at = i
      break
    }
  }
  const room = SNIPPET_CHARS - 2
  let start = Math.max(0, at - Math.floor((room - needle.length) / 2))
  start = Math.min(start, chars.length - room)
  const end = Math.min(chars.length, start + room)
  return `${start > 0 ? '…' : ''}${chars.slice(start, end).join('')}${end < chars.length ? '…' : ''}`
}

type Field = SearchMatch['field']

function nodeFields(
  node: CanvasNodeSummaryDto,
  noteTexts: ReadonlyMap<string, string>,
): [Field, string | undefined][] {
  return [
    ['title', node.title],
    ['text', noteTexts.get(node.id)],
    ['requirement', node.data?.requirement],
    ['tags', node.data?.tags?.length ? node.data.tags.join(', ') : undefined],
    ['url', node.data?.url],
    ['command', node.terminal?.command ?? undefined],
  ]
}

function descendants(spaces: SearchSpace[], rootId: string): Set<string> {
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

/** Case-insensitive substring search; title and name matches rank before content matches. */
export function searchCanvas(input: SearchInput): {
  matches: SearchMatch[]
  total: number
  truncated: false
} {
  const needle = input.query.toLowerCase()
  const wants = (kind: string) => !input.kinds?.length || input.kinds.includes(kind)
  const names = new Map(input.spaces.map(space => [space.id, space.name]))
  const inScope = input.spaceId ? descendants(input.spaces, input.spaceId) : undefined
  const location = (spaceId: string | null | undefined) => {
    const id = spaceId && names.has(spaceId) ? spaceId : null
    return { spaceId: id, spaceName: id ? (names.get(id) ?? null) : null }
  }
  const titleTier: SearchMatch[] = []
  const contentTier: SearchMatch[] = []
  if (wants('space')) {
    for (const space of input.spaces) {
      if (inScope && (space.id === input.spaceId || !inScope.has(space.id))) {
        continue
      }
      if (space.name.toLowerCase().includes(needle)) {
        titleTier.push({
          type: 'space',
          id: space.id,
          title: space.name,
          ...location(space.parentSpaceId),
          field: 'name',
          snippet: snippetAround(space.name, input.query),
        })
      }
    }
  }
  for (const node of input.nodes) {
    if (!wants(node.kind) || (inScope && !(node.spaceId && inScope.has(node.spaceId)))) {
      continue
    }
    const hit = nodeFields(node, input.noteTexts).find(
      ([, value]) => value !== undefined && value.toLowerCase().includes(needle),
    )
    if (hit) {
      const [field, value] = hit
      ;(field === 'title' ? titleTier : contentTier).push({
        type: 'node',
        id: node.id,
        kind: node.kind,
        title: node.title,
        ...location(node.spaceId),
        field,
        snippet: snippetAround(value!, input.query),
      })
    }
  }
  const matches = [...titleTier, ...contentTier]
  return { matches, total: matches.length, truncated: false }
}
