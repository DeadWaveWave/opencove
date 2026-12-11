import { defineCommand, type CommandContext } from '../core/command'
import { usage } from '../core/errors'
import { chooseProject } from './tree'
import { SEARCH_KINDS, searchCanvas, type SearchMatch } from './searchModel'
import type { ListProjectsResult, ListSpacesResult } from '../../../shared/contracts/dto'
import type { GetNodeResult, ListNodesResult } from '../../../shared/contracts/dto/nodeControl'

const MATCH_FIELDS = ['type', 'id', 'kind', 'title', 'spaceId', 'spaceName', 'field', 'snippet']
const NOTE_READ_CONCURRENCY = 8
/** Kinds whose searchable body is not in node.list and needs one node.get each. */
const BODY_TEXT_KINDS = new Set(['note'])

export interface SearchResult {
  query: string
  scope: {
    projectId: string
    projectName: string
    spaceId: string | null
    spaceName: string | null
  }
  matches: SearchMatch[]
  total: number
  truncated: boolean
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

export const searchCommand = defineCommand({
  path: ['search'],
  summary: 'Find nodes and Spaces by the words you remember',
  description:
    'Case-insensitive match on node titles, note text, task requirements and tags, website URLs, terminal commands and Space names, in your project unless --project or --space narrows it ("scope" says which). Title matches first; each match names its field and an excerpt. No match is success. Read-only.',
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
    fields: [
      'query',
      'scope',
      'matches',
      ...MATCH_FIELDS.map(field => `matches.${field}`),
      'total',
      'truncated',
    ],
    columns: ['type', 'id', 'kind', 'title', 'space', 'field', 'snippet'],
    tableFields: { space: ['spaceName'] },
    examples: ['--fields matches.id', '{"matches":[{"id":"node-123"}]}'],
  },
  examples: [
    'opencove search "review"',
    'opencove search "login" --kind task --kind note -o table',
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
    const found = searchCanvas({
      query,
      spaces: spaces.spaces,
      nodes: nodes.nodes,
      noteTexts: texts,
      kinds,
      ...(spaceId ? { spaceId } : {}),
    })
    return {
      query,
      scope: {
        projectId: project.id,
        projectName: project.name,
        spaceId: spaceId ?? null,
        spaceName: spaceId ? (spaces.spaces.find(s => s.id === spaceId)?.name ?? null) : null,
      },
      ...found,
    }
  },
})
