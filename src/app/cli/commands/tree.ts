import { defineCommand, type CommandContext } from '../core/command'
import { CliError, usage } from '../core/errors'
import { setOption } from '../core/wordEdits'
import { shellWord } from '../core/shellWord'
import { buildTree, treeText, type TreeInput, type TreeResult } from './treeModel'
import { noticeUnlistedNodes } from './unlistedNodes'
import type { AgentRunSnapshot } from '../../../shared/contracts/dto/agentRunState'
import type {
  GetSpaceResult,
  ListProjectsResult,
  ListSpacesResult,
} from '../../../shared/contracts/dto'
import type { ListNodesResult } from '../../../shared/contracts/dto/nodeControl'

const nodeFields = ['id', 'shortId', 'kind', 'title', 'state', 'provider', 'frame', 'isSelf']
const spaceFields = [
  'id',
  'shortId',
  'name',
  'parentSpaceId',
  'directoryPath',
  'rect',
  'nodeCount',
  'spaceCount',
  'spaces',
  'nodes',
]

/**
 * The project ID a one-project read sends (space list, worktree list): --project (inside OpenCove
 * it defaults to the caller's), else chooseProject. Never left to the Worker's "active" project.
 */
export async function projectForRead(ctx: CommandContext, name: string): Promise<string> {
  if (ctx.options.project !== undefined) {
    return String(ctx.options.project)
  }
  const { projects } = (await ctx.invoke('project.list', null)) as ListProjectsResult
  return (await chooseProject(ctx, projects, name)).id
}

/** At most this many per-project commands in the "several projects" refusal. */
const PROJECT_CHOICES = 5

/**
 * The project a whole-project read works on: --project, the project of --space, or the only one.
 * With several projects and none implied, the refusal names the command and offers the caller's
 * own command with --project for each project.
 */
export async function chooseProject(
  ctx: CommandContext,
  projects: ListProjectsResult['projects'],
  name: string,
) {
  let projectId = ctx.options.project as string | undefined
  if (projectId === undefined && ctx.options.space !== undefined) {
    projectId = ((await ctx.invoke('space.get', { spaceId: ctx.options.space })) as GetSpaceResult)
      .projectId
  }
  if (projectId === undefined && projects.length === 1) {
    projectId = projects[0].id
  }
  if (projectId === undefined) {
    throw projects.length
      ? new CliError(
          'cli.ambiguous',
          6,
          `${name} needs --project because several projects exist and no project is implied. Nothing was changed.`,
          'Repeat the command with --project and one of the candidates.',
          {
            candidates: projects.map(project => ({
              id: project.id,
              kind: 'project',
              name: project.name,
            })),
          },
          undefined,
          [
            ...projects.slice(0, PROJECT_CHOICES).map(({ id }) => {
              const words = [...(ctx.argv ?? [name])]
              setOption(words, 'project', id)
              return ['opencove', ...words.map(shellWord)].join(' ')
            }),
            'opencove project list',
          ],
        )
      : new CliError(
          'project.not_found',
          1,
          'No project exists.',
          'Ask the user to add a project in OpenCove.',
        )
  }
  const project = projects.find(candidate => candidate.id === projectId)
  if (!project) {
    throw new CliError(
      'project.not_found',
      1,
      `Project ${JSON.stringify(projectId)} was not found. Nothing was changed.`,
      undefined,
      undefined,
      undefined,
      ['opencove project list'],
    )
  }
  return project
}

async function agentSnapshots(ctx: CommandContext, projectId: string) {
  try {
    const { agents } = (await ctx.invoke('agent.list', { projectId })) as {
      agents: AgentRunSnapshot[]
    }
    return agents
  } catch (error) {
    if (error instanceof CliError && error.exitCode === 130) {
      throw error
    }
    ctx.io.stderr.write('Notice: agent state unavailable; agent states are shown as unknown.\n')
    return []
  }
}

export const treeCommand = defineCommand({
  path: ['tree'],
  readOnly: true,
  summary: 'Show every Space and node of a project as one tree',
  description:
    'Spaces (nested ones indented) with their nodes in reading order, then the root canvas and the other projects; "← you" marks your node and the ID prefixes work as selectors. Over 60 rows a Space shows one count line (--full lists every node). -o json has full IDs and frames.',
  connect: true,
  options: {
    project: {
      type: 'string',
      selector: 'project',
      valueName: 'selector',
      description: 'Project to show',
      // An explicit --space names its own project; your project must not hide it.
      defaultSelfUnless: ['space'],
    },
    space: {
      type: 'string',
      selector: 'space',
      valueName: 'selector',
      description: 'Show only this Space and its child Spaces',
      defaultSelf: false,
    },
    full: {
      type: 'boolean',
      description: 'List every node',
    },
    depth: {
      type: 'number',
      valueName: 'n',
      description: 'Levels below the project; 1 = Spaces with node counts',
    },
  },
  validateBeforeConnect: ({ options }) => {
    const depth = options.depth
    if (depth !== undefined && (!Number.isInteger(depth) || (depth as number) < 1)) {
      usage('--depth must be a whole number of at least 1.')
    }
  },
  buildInput: () => null,
  textOutput: (result, { options }) =>
    treeText(result as TreeResult, { full: options.full === true }),
  render: {
    fields: [
      'project',
      'project.id',
      'project.name',
      'rootNodeCount',
      'otherProjects',
      'unlistedNodes',
      'rootNodes',
      ...nodeFields.map(field => `rootNodes.${field}`),
      'spaces',
      ...spaceFields.map(field => `spaces.${field}`),
      ...nodeFields.map(field => `spaces.nodes.${field}`),
    ],
    examples: ['opencove tree -o json --fields project.name', '{"project":{"name":"Lab"}}'],
  },
  examples: [
    'opencove tree',
    'opencove tree --depth 1',
    'opencove tree --space Review',
    'opencove tree -o json',
  ],
  async execute(ctx): Promise<TreeResult> {
    const projects = ((await ctx.invoke('project.list', null)) as ListProjectsResult).projects
    const project = await chooseProject(ctx, projects, 'tree')
    const inside = ctx.io.env.OPENCOVE_ENV === '1' || ctx.selfSelected === true
    const [spaces, nodes, agents, identity] = await Promise.all([
      ctx.invoke('space.list', { projectId: project.id }) as Promise<ListSpacesResult>,
      ctx.invoke('node.list', { projectId: project.id }) as Promise<ListNodesResult>,
      agentSnapshots(ctx, project.id),
      inside ? ctx.whoami() : undefined,
    ])
    const input: TreeInput = {
      project: { id: project.id, name: project.name, path: project.path },
      projectIds: projects.map(candidate => candidate.id),
      otherProjects: projects
        .filter(candidate => candidate.id !== project.id)
        .map(({ id, name }) => ({ id, name })),
      spaces: spaces.spaces,
      nodes: nodes.nodes,
      unlistedNodes: nodes.unlistedNodes,
      agents,
      selfNodeId: identity && identity.projectId === project.id ? identity.nodeId : null,
      spaceId: ctx.options.space as string | undefined,
      depth: ctx.options.depth as number | undefined,
    }
    const tree = buildTree(input)
    noticeUnlistedNodes(ctx, tree.unlistedNodes ?? [])
    return tree
  },
})
