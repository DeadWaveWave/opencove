import { defineCommand, type CommandContext } from '../core/command'
import { CliError, usage } from '../core/errors'
import { buildTree, treeText, type TreeInput, type TreeResult } from './treeModel'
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

export async function chooseProject(ctx: CommandContext, projects: ListProjectsResult['projects']) {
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
          'tree needs --project because several projects exist and no project is implied. Nothing was changed.',
          'Repeat the command with --project and one of the candidates.',
          { candidates: projects.map(({ id, name }) => ({ id, kind: 'project', name })) },
          undefined,
          [
            ...projects.slice(0, 2).map(({ id }) => `opencove tree --project ${id}`),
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
  summary: 'Show every Space and node of a project as one tree',
  description:
    'The cheapest way to orient yourself: the project, its Spaces (nested Spaces indented), each Space\'s nodes in reading order, then the root canvas. IDs are prefixes you can paste back as selectors; "← you" marks your own node. Inside OpenCove the project is yours; outside, --project is required when several exist. --space shows one Space and its child Spaces; --depth 1 shows Spaces with node counts only. Read-only. With more than 60 rows the text shows one count line per Space; --full lists every node. Use -o json for full IDs and frames.',
  connect: true,
  options: {
    project: {
      type: 'string',
      selector: 'project',
      valueName: 'selector',
      description: 'Project to show; defaults to yours inside OpenCove',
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
      description: 'List every node even when the tree has more than 60 rows',
    },
    depth: {
      type: 'number',
      valueName: 'n',
      description: 'Levels to show below the project; 1 lists Spaces with node counts only',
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
    'opencove tree --space "Review"',
    'opencove tree --project "Lab" -o json',
  ],
  async execute(ctx): Promise<TreeResult> {
    const projects = ((await ctx.invoke('project.list', null)) as ListProjectsResult).projects
    const project = await chooseProject(ctx, projects)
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
      spaces: spaces.spaces,
      nodes: nodes.nodes,
      agents,
      selfNodeId: identity && identity.projectId === project.id ? identity.nodeId : null,
      spaceId: ctx.options.space as string | undefined,
      depth: ctx.options.depth as number | undefined,
    }
    return buildTree(input)
  },
})
