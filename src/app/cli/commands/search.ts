import { defineCommand, type CommandContext } from '../core/command'
import { usage } from '../core/errors'
import { shellWord } from '../core/shellWord'
import { chooseProject } from './tree'
import type { ListScope } from './listScope'
import { SEARCHED_FIELDS, SEARCH_KINDS, searchCanvas, type SearchMatch } from './searchModel'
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
  matchedAll: number
  matches: SearchMatch[]
  total: number
  truncated: boolean
  /** Only when nothing matched: what was searched, and how the query was read. */
  searched?: { fields: readonly string[]; terms: string[] }
  /** Only when nothing matched inside --space: the same search over the whole project. */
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

function projectWideSearch(ctx: CommandContext, query: string, kinds: string[], projectId: string) {
  return [
    'opencove',
    'search',
    shellWord(query),
    ...kinds.flatMap(kind => ['--kind', kind]),
    ...(ctx.explicitOptions?.has('project') ? ['--project', shellWord(projectId)] : []),
  ].join(' ')
}

export const searchCommand = defineCommand({
  path: ['search'],
  summary: 'Find nodes and Spaces by the words you remember',
  description:
    'Matches any word (a "quoted phrase" is one word) in titles, note text, task requirements and tags, URLs, commands, file paths and Space names of your project or --space ("scope"). Ranked by words matched, titles first; partial matches list "terms". No match is success and says what was searched. Read-only.',
  connect: true,
  positionals: [{ name: 'text', required: true }],
  options: {
    kind: {
      type: 'string',
      multiple: true,
      valueName: 'kind',
      choices: SEARCH_KINDS,
      description: 'Keep this kind (repeatable); "space" for Spaces',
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
    if (!positionals[0]?.trim()) {
      usage('search needs non-blank text, e.g. opencove search "review".')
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
    tableFooter: (value, count) =>
      `${count} match${count === 1 ? '' : 'es'} (${(value as SearchResult).matchedAll} contain every word)`,
    examples: [
      '--fields id,title',
      '{"query":"review","scope":{},"matchedAll":1,"total":1,"truncated":false,"matches":[{"id":"node-123","title":"Review"}]}',
    ],
  },
  examples: [
    'opencove search "review"',
    `opencove search 'ideas "next release"' --kind note -o table`,
    'opencove search "pnpm test" --kind terminal --space "Build"',
  ],
  async execute(ctx): Promise<SearchResult> {
    const query = ctx.positionals[0]!
    const kinds = kindsOf(ctx.options.kind)
    const projects = ((await ctx.invoke('project.list', null)) as ListProjectsResult).projects
    const project = await chooseProject(ctx, projects)
    const [spaces, nodes] = await Promise.all([
      ctx.invoke('space.list', { projectId: project.id }) as Promise<ListSpacesResult>,
      ctx.invoke('node.list', { projectId: project.id }) as Promise<ListNodesResult>,
    ])
    const spaceId = ctx.options.space as string | undefined
    const bodyKinds = [...BODY_TEXT_KINDS].filter(kind => !kinds.length || kinds.includes(kind))
    const texts = await noteTexts(
      ctx,
      nodes.nodes.filter(node => bodyKinds.includes(node.kind)).map(node => node.id),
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
      matchedAll: found.matchedAll,
      matches: found.matches,
      total: found.total,
      truncated: found.truncated,
      ...(empty ? { searched: { fields: SEARCHED_FIELDS, terms } } : {}),
      ...(empty && spaceId ? { next: [projectWideSearch(ctx, query, kinds, project.id)] } : {}),
    }
  },
})
