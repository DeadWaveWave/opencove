import { defineCommand, type CommandContext } from '../core/command'
import { usage } from '../core/errors'
import { shellWord } from '../core/shellWord'
import { chooseProject } from './tree'
import { projectSelector, type ListScope } from './listScope'
import {
  SEARCHED_FIELDS,
  SEARCH_KINDS,
  parseSearchQuery,
  searchCanvas,
  spaceSubtree,
  type SearchMatch,
} from './searchModel'
import type { ListProjectsResult, ListSpacesResult } from '../../../shared/contracts/dto'
import type { GetNodeResult, ListNodesResult } from '../../../shared/contracts/dto/nodeControl'

const MATCH_FIELDS = ['type', 'id', 'kind', 'title', 'spaceId', 'spaceName', 'field', 'snippet']
const TABLE_COLUMNS = ['kind', 'title', 'space', 'field', 'snippet']
/** At most this many node.get reads run at once; every note in scope is read (no count cap). */
const NOTE_READ_CONCURRENCY = 8
/** Kinds whose searchable body is not in node.list and needs one node.get each. */
const BODY_TEXT_KINDS = new Set(['note'])

export interface SearchResult {
  query: string
  scope: Pick<ListScope, 'project' | 'space'>
  /** How many matches contain every term of the query. */
  fullMatches: number
  matches: SearchMatch[]
  total: number
  truncated: boolean
  /** Only when nothing matched: what was searched, and how the query was read. */
  searched?: { fields: readonly string[]; terms: string[] }
  /** Only when nothing matched: the wider reads (whole project, every kind, then tree). */
  next?: string[]
}

function kindsOf(value: unknown): string[] {
  return value === undefined ? [] : (Array.isArray(value) ? value : [value]).map(String)
}

/** Note text is not part of node.list; read it only for the notes the search can match. */
async function noteTexts(ctx: CommandContext, ids: string[]) {
  const texts = new Map<string, string>()
  for (let i = 0; i < ids.length; i += NOTE_READ_CONCURRENCY) {
    await Promise.all(
      ids.slice(i, i + NOTE_READ_CONCURRENCY).map(async nodeId => {
        const { node } = (await ctx.invoke('node.get', { nodeId })) as GetNodeResult
        const text = (node.data as { text?: unknown }).text
        if (typeof text === 'string') {
          texts.set(nodeId, text)
        }
      }),
    )
  }
  return texts
}

/** The same search over the whole project; the project is named unless it is the caller's own. */
function projectWideSearch(ctx: CommandContext, query: string, kinds: string[], projectId: string) {
  const project = projectSelector(ctx.io.env, projectId)
  return [
    'opencove',
    'search',
    shellWord(query),
    ...kinds.flatMap(kind => ['--kind', kind]),
    ...(project === '@self' ? [] : ['--project', shellWord(project)]),
  ].join(' ')
}

/**
 * The wider reads after a search found nothing: the whole project when --space narrowed it, else
 * every kind when --kind narrowed it, then tree for the whole project.
 */
function widerReads(ctx: CommandContext, query: string, kinds: string[], projectId: string) {
  if (ctx.options.space !== undefined) {
    return [projectWideSearch(ctx, query, kinds, projectId)]
  }
  const project = projectSelector(ctx.io.env, projectId)
  return [
    ...(kinds.length ? [projectWideSearch(ctx, query, [], projectId)] : []),
    ['opencove tree', ...(project === '@self' ? [] : ['--project', shellWord(project)])].join(' '),
  ]
}

/** The table footer: the match count, or what an empty search read. */
function searchFooter(value: SearchResult, count: number): string {
  if (count || !value.searched) {
    return `${count} match${count === 1 ? '' : 'es'} (${value.fullMatches} contain every word)`
  }
  const where = value.scope.space
    ? `Space ${JSON.stringify(value.scope.space.name)} and its child Spaces`
    : `project ${JSON.stringify(value.scope.project?.name ?? '')}`
  return `No match in ${where} (${value.searched.fields.join(', ')}).`
}

export const searchCommand = defineCommand({
  path: ['search'],
  readOnly: true,
  summary: 'Find nodes and Spaces by the words you remember',
  description:
    'Matches any word (a "quoted phrase" is one word) in titles, note text, task requirements and tags, URLs, commands, file paths and Space names; best matches first, a partial match lists its "terms". No match is success and names what was searched.',
  connect: true,
  positionals: [{ name: 'text', required: true, freeText: true }],
  options: {
    kind: {
      type: 'string',
      multiple: true,
      valueName: 'kind',
      choices: SEARCH_KINDS,
      description: 'Only this kind (repeatable); space for Spaces',
    },
    project: {
      type: 'string',
      selector: 'project',
      valueName: 'selector',
      description: 'Project to search',
    },
    space: {
      type: 'string',
      selector: 'space',
      valueName: 'selector',
      description: 'Only this Space and its child Spaces',
      defaultSelf: false,
    },
  },
  validateBeforeConnect: ({ positionals }) => {
    // Quotes alone ('""') leave no word: every field would match the empty string.
    if (!positionals[0]?.trim() || !parseSearchQuery(positionals[0]).terms.some(Boolean)) {
      usage(
        'search needs a word or a "quoted phrase" to look for; quotes and spaces alone match nothing. Nothing was searched.',
      )
    }
  },
  buildInput: () => null,
  render: {
    defaultLimit: 20,
    listKey: 'matches',
    fields: [...MATCH_FIELDS, 'terms'],
    columns: TABLE_COLUMNS,
    tableColumns: value =>
      (value as SearchResult).matches.some(match => match.terms)
        ? [...TABLE_COLUMNS, 'terms']
        : TABLE_COLUMNS,
    tableFields: { kind: ['kind', 'type'], space: ['spaceName'], terms: ['terms'] },
    tableFooter: (value, count) => searchFooter(value as SearchResult, count),
    examples: [
      '--fields id,title',
      '{"query":"review","scope":{},"fullMatches":1,"total":1,"truncated":false,"matches":[{"id":"node-123","title":"Review"}]}',
    ],
  },
  examples: [
    'opencove search review',
    `opencove search 'ideas "next release"' --kind note`,
    'opencove search "pnpm test" --kind terminal -o table',
  ],
  async execute(ctx): Promise<SearchResult> {
    const query = ctx.positionals[0]!
    const kinds = kindsOf(ctx.options.kind)
    const projects = ((await ctx.invoke('project.list', null)) as ListProjectsResult).projects
    const project = await chooseProject(ctx, projects, 'search')
    const [spaces, nodes] = await Promise.all([
      ctx.invoke('space.list', { projectId: project.id }) as Promise<ListSpacesResult>,
      ctx.invoke('node.list', { projectId: project.id }) as Promise<ListNodesResult>,
    ])
    const spaceId = ctx.options.space as string | undefined
    const bodyKinds = [...BODY_TEXT_KINDS].filter(kind => !kinds.length || kinds.includes(kind))
    // --space: only the notes the search can match, those of that Space and its children.
    const inScope = spaceId ? spaceSubtree(spaces.spaces, spaceId) : undefined
    const texts = await noteTexts(
      ctx,
      nodes.nodes
        .filter(node => bodyKinds.includes(node.kind))
        .filter(node => !inScope || (node.spaceId !== null && inScope.has(node.spaceId)))
        .map(node => node.id),
    )
    const { terms, ...found } = searchCanvas({
      query,
      spaces: spaces.spaces,
      nodes: nodes.nodes,
      noteTexts: texts,
      kinds,
      ...(spaceId ? { spaceId } : {}),
    })
    const empty = found.matches.length === 0
    return {
      query,
      scope: {
        project: { id: project.id, name: project.name },
        space: spaceId
          ? { id: spaceId, name: spaces.spaces.find(s => s.id === spaceId)?.name ?? spaceId }
          : null,
      },
      fullMatches: found.fullMatches,
      total: found.total,
      matches: found.matches,
      truncated: found.truncated,
      ...(empty ? { searched: { fields: SEARCHED_FIELDS, terms } } : {}),
      ...(empty ? { next: widerReads(ctx, query, kinds, project.id) } : {}),
    }
  },
})
