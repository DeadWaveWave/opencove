import { whoamiTree, whoamiTreeText } from './whoamiTree'
import { lineageFields, lineageFieldDescriptions } from '../core/nodeLineage'
import { contextNodeSummary, contextSelf } from './contextNodes'
import { agentMetadataFields, nodeAgentMetadata } from '../core/agentMetadata'
import { defineCommand } from '../core/command'
import { identityFields, identityText } from '../core/identity'
import { usage } from '../core/errors'
import type { ListProjectsResult, GetSpaceResult } from '../../../shared/contracts/dto'
import type { ListNodesResult } from '../../../shared/contracts/dto/nodeControl'
import { shellWord } from '../core/shellWord'
const selfSelector = shellWord('@self')
const accessFields = ['access', 'access.level', 'access.allows', 'access.guide']

export const identityCommands = [
  defineCommand({
    path: ['whoami'],
    summary: 'Show who you are to OpenCove: node, Space, project and access',
    description:
      'In an OpenCove terminal caller is session-grant (scope interact); with a desktop token, bearer (admin). IDs are null without a session identity. access says what your level allows. canvasReachable: false means this terminal runs on another Worker than its canvas: canvas and agent commands are refused there, files and Git work. lineageQuota is how many more agents your tree may start; idle agents count.',
    connect: true,
    textOutput: whoamiTreeText,
    operation: 'system.whoami',
    buildInput: () => ({}),
    options: {
      tree: {
        type: 'boolean',
        description: 'Show who holds each agent slot, its work state and how to stop it',
      },
    },
    execute: whoamiTree,
    render: {
      fields: [...identityFields, ...accessFields, 'tree', 'tree.occupants'],
      examples: [
        'opencove whoami --fields caller,scope',
        '{"caller":"session-grant","scope":"interact"}',
      ],
    },
    examples: [
      'opencove whoami',
      'opencove whoami --tree',
      'opencove whoami --fields caller,scope,nodeId',
    ],
  }),
  defineCommand({
    path: ['context'],
    readOnly: true,
    summary: 'Show your Space, its project and the nodes around you',
    description:
      'Inside OpenCove it shows your own Space (space: null outside every Space); outside, pass --space or --project. self is you; project and space are what you asked about. A node state is the task status, an agent work state (unknown when not observed) or a terminal session lifecycle. For the whole project use tree.',
    connect: true,
    textOutput: identityText,
    options: {
      space: {
        type: 'string',
        valueName: 'id',
        description: 'Show this Space instead of yours',
        defaultSelf: false,
      },
      project: {
        type: 'string',
        valueName: 'id',
        description: 'Show this project (its active Space)',
      },
    },
    buildInput: ({ options }) => {
      if (options.space === undefined && options.project === undefined) {
        usage('context requires --space or --project outside OpenCove.')
      }
      return null
    },
    render: {
      examples: [
        `opencove context --space ${selfSelector} --fields space.name`,
        '{"space":{"name":"Main"}}',
      ],
      fields: [
        'self',
        ...identityFields.map(field => `self.${field}`),
        'self.node',
        ...[
          'id',
          'kind',
          'title',
          'state',
          ...lineageFields,
          ...agentMetadataFields,
          'taskNodeId',
        ].map(field => `self.node.${field}`),
        'project',
        'project.id',
        'project.name',
        'project.path',
        'space',
        'space.id',
        'space.name',
        'space.directoryPath',
        'nodes',
        'nodes.id',
        'nodes.kind',
        'nodes.title',
        'nodes.state',
        ...lineageFields.map(field => `nodes.${field}`),
        ...agentMetadataFields.map(field => `nodes.${field}`),
        'nodes.taskNodeId',
        'next',
      ],
      fieldDescriptions: Object.fromEntries(
        ['self.node', 'nodes'].flatMap(prefix =>
          Object.entries(lineageFieldDescriptions).map(([field, description]) => [
            `${prefix}.${field}`,
            description,
          ]),
        ),
      ),
    },
    examples: [
      'opencove context',
      `opencove context --space ${selfSelector} --fields space,nodes`,
      'opencove context --project project-123 --fields project,space,next',
    ],
    async execute({ options, explicitOptions, io, invoke, selfSelected, whoami }) {
      const inside = io.env.OPENCOVE_ENV === '1' || selfSelected
      const identity = inside ? await whoami() : undefined
      const projects = ((await invoke('project.list', null)) as ListProjectsResult).projects
      let projectId = options.project as string | undefined
      let spaceId = options.space as string | undefined
      let space: GetSpaceResult['space'] | undefined
      if (!spaceId) {
        spaceId =
          inside && !explicitOptions?.has('project')
            ? (identity?.spaceId ?? undefined)
            : (projects.find(project => project.id === projectId)?.activeSpaceId ?? undefined)
      }
      if (spaceId) {
        const result = (await invoke('space.get', { spaceId })) as GetSpaceResult
        projectId = result.projectId
        space = result.space
      }
      const project = projects.find(candidate => candidate.id === projectId)
      const nodes = spaceId
        ? ((await invoke('node.list', { space: { kind: 'spaceId', spaceId } })) as ListNodesResult)
            .nodes
        : []
      const enrichedNodes = await nodeAgentMetadata(
        nodes,
        { invoke, io, options },
        { spaceId, projectId },
        true,
      )
      const target =
        spaceId && spaceId === identity?.spaceId
          ? selfSelector
          : spaceId
            ? shellWord(spaceId)
            : undefined
      const projectTarget = projectId === identity?.projectId ? selfSelector : shellWord(projectId!)
      const next = target
        ? [
            `opencove node list --space ${target}`,
            `opencove space get --space ${target}`,
            `opencove node create note --space ${target} --text 'Progress update'`,
          ]
        : [
            `opencove space list --project ${projectTarget}`,
            `opencove mount list --project ${projectTarget}`,
            'opencove project list',
          ]
      if (inside && identity?.nodeId) {
        next.unshift(`opencove node get --node ${selfSelector}`)
      }
      if (nodes.some(node => node.kind === 'task')) {
        next.push(`opencove node list --space ${target} --kind task --fields id,title,data.status`)
      }
      return {
        self: await contextSelf(identity, nodes, { invoke, io, options }),
        project: project ? { id: project.id, name: project.name, path: project.path } : null,
        space: space
          ? { id: space.id, name: space.name, directoryPath: space.directoryPath }
          : null,
        nodes: enrichedNodes.filter(node => node.id !== identity?.nodeId).map(contextNodeSummary),
        next,
      }
    },
  }),
]
