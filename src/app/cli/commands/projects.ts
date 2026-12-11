import type { AddProjectResult } from '../../../shared/contracts/dto/workspaceBootstrap'
import type {
  ListMountsResult,
  ListNodesResult,
  ListProjectsResult,
  ListSpacesResult,
} from '../../../shared/contracts/dto'
import type { RemoveProjectResult } from '../../../shared/contracts/dto/projectControl'
import { defineCommand } from '../core/command'
import { CliError, usage } from '../core/errors'
import { declaredOutput } from './declaredOutput'

export const projectAddCommand = defineCommand({
  path: ['project', 'add'],
  summary: 'Add a local directory as a project',
  description:
    'The path must be an existing absolute local directory on the Worker. An existing project at the same path is reused with its saved name. Agents cannot add projects: ask the user to add the project in OpenCove.',
  connect: true,
  operation: 'project.add',
  options: {
    path: {
      type: 'string',
      valueName: 'dir',
      description: 'Add this local directory',
      required: true,
    },
    name: {
      type: 'string',
      valueName: 'name',
      description: 'Name a new project; defaults to the directory name',
    },
  },
  render: declaredOutput(
    [
      'id',
      'name',
      'path',
      'defaultSpace',
      'defaultSpace.id',
      'defaultSpace.name',
      'defaultSpace.directoryPath',
      'defaultSpace.rect',
      'defaultSpace.rect.x',
      'defaultSpace.rect.y',
      'defaultSpace.rect.width',
      'defaultSpace.rect.height',
    ],
    { id: 'project-123' },
  ),
  examples: ['opencove project add --path /workspace/app --name "App"'],
  buildInput: ({ options: o }) => {
    if (typeof o.path !== 'string' || !o.path.trim()) {
      usage('--path must not be blank')
    }
    if (o.name !== undefined && !String(o.name).trim()) {
      usage('--name must not be blank')
    }
    return { path: o.path, name: o.name }
  },
  async execute({ invoke, input }) {
    let result: AddProjectResult
    try {
      result = (await invoke('project.add', input)) as AddProjectResult
    } catch (error) {
      if (
        error instanceof CliError &&
        error.code === 'common.forbidden' &&
        (error.details as { reason?: string } | undefined)?.reason === 'operation_denied'
      ) {
        throw new CliError(
          error.code,
          error.exitCode,
          'Adding a project requires a human decision in OpenCove. Agents cannot add projects.',
          'Ask the user to add the project in OpenCove.',
          error.details,
        )
      }
      throw error
    }
    if (!result.project) {
      throw new CliError(
        'cli.result_unavailable',
        1,
        'The project was added, but this Worker did not return its details.',
        'Run "opencove project list" to find it. Do not repeat the add command.',
      )
    }
    const space = result.space
    return {
      ...result.project,
      defaultSpace: space
        ? { id: space.id, name: space.name, directoryPath: space.directoryPath, rect: space.rect }
        : null,
    }
  },
})

const projectOption = (description: string, defaultSelf: boolean) =>
  ({
    type: 'string',
    valueName: 'selector',
    required: true,
    selector: 'project',
    defaultSelf,
    description,
  }) as const

export const projectRenameCommand = defineCommand({
  path: ['project', 'rename'],
  summary: 'Rename a project',
  description:
    'Change the name OpenCove shows for a project. Surrounding whitespace is removed and a blank name is rejected. The same name succeeds with changed: false. The folder on disk is not renamed. Without --project the project of your own terminal is renamed.',
  connect: true,
  operation: 'project.rename',
  requireOperationDiscovery: true,
  options: {
    project: projectOption('Select the project to rename', true),
    name: { type: 'string', valueName: 'text', required: true, description: 'Set the new name' },
  },
  render: declaredOutput(['changed', 'revision', 'id', 'name', 'previousName', 'warnings'], {
    changed: true,
    revision: 12,
    id: 'project-123',
    name: 'App',
    previousName: 'app',
    warnings: [],
  }),
  examples: [
    'opencove project rename --project project-123 --name "App"',
    'opencove project rename --project @self --name "Review"',
  ],
  buildInput: ({ options: o }) => {
    if (typeof o.name !== 'string' || !o.name.trim()) {
      usage('--name must not be blank')
    }
    return { projectId: o.project, name: o.name }
  },
})

export const projectRemoveCommand = defineCommand({
  path: ['project', 'remove'],
  summary: 'Remove a project from OpenCove and stop its sessions',
  description: [
    'Does what Remove project does in OpenCove: the project, its Spaces and nodes leave the canvas and every terminal and agent session in it is stopped. Files on disk, project mounts and approved folders are never touched. This cannot be undone; re-adding the folder creates a new, empty project.',
    'Use --dry-run first: it reports the Spaces, nodes by kind, sessions that would be stopped and mounts, and writes nothing. A project that contains your own terminal is refused unless you pass --including-self, which also ends your terminal.',
  ].join('\n\n'),
  connect: true,
  mutation: true,
  operation: 'project.remove',
  requireOperationDiscovery: true,
  options: {
    project: projectOption('Select the project to remove; there is no default', false),
    'dry-run': { type: 'boolean', description: 'Report the scope and write nothing' },
    'including-self': {
      type: 'boolean',
      description: 'Allow removing the project that contains your own terminal',
    },
  },
  render: declaredOutput(
    [
      'changed',
      'dryRun',
      'revision',
      'id',
      'name',
      'path',
      'scope',
      'scope.spaces',
      'scope.nodes',
      'scope.nodes.total',
      'scope.nodes.byKind',
      'scope.sessions',
      'scope.mounts',
      'scope.containsCaller',
      'runtimeCleanup',
      'runtimeCleanup.attempted',
      'runtimeCleanup.ok',
      'runtimeCleanup.failed',
      'activeProjectId',
      'warnings',
    ],
    {
      changed: false,
      dryRun: true,
      revision: 12,
      id: 'project-123',
      name: 'App',
      scope: { spaces: 2, nodes: { total: 5, byKind: { terminal: 2, note: 3 } } },
      warnings: [],
    },
  ),
  examples: [
    'opencove project remove --project "App" --dry-run',
    'opencove project remove --project project-123',
  ],
  buildInput: ({ options: o }) => ({
    projectId: o.project,
    ...(o['dry-run'] === true ? { dryRun: true } : {}),
    ...(o['including-self'] === true ? { includingSelf: true } : {}),
  }),
  async execute({ invoke, input, io }) {
    let result: RemoveProjectResult
    try {
      result = (await invoke('project.remove', input)) as RemoveProjectResult
    } catch (error) {
      if (error instanceof CliError && error.code === 'project.contains_caller') {
        const projectId = (input as { projectId: string }).projectId
        throw new CliError(
          error.code,
          1,
          error.message,
          `Nothing was changed. Preview with "opencove project remove --project ${projectId} --dry-run --including-self"; removing it ends this terminal too.`,
          error.details,
        )
      }
      throw error
    }
    if (result.runtimeCleanup && !result.runtimeCleanup.ok) {
      io.stderr.write(
        'Notice: the project was removed, but OpenCove could not confirm that every session stopped; see runtimeCleanup.failed.\n',
      )
    }
    return result
  },
})

type NodeSummary = ListNodesResult['nodes'][number]

export const projectGetCommand = defineCommand({
  path: ['project', 'get'],
  summary: 'Show one project with its Spaces, nodes and mounts',
  description:
    'Reports the project path, how many Spaces it has, how many nodes of each kind (rootCanvas counts nodes outside every Space) and its mounts. Without --project the project of your own terminal is shown.',
  connect: true,
  options: { project: projectOption('Select the project to show', true) },
  render: declaredOutput(
    [
      'id',
      'name',
      'path',
      'worktreesRoot',
      'active',
      'activeSpaceId',
      'spaces',
      'nodes',
      'nodes.total',
      'nodes.byKind',
      'nodes.rootCanvas',
      'mounts',
    ],
    {
      id: 'project-123',
      name: 'App',
      path: '/workspace/app',
      spaces: 2,
      nodes: { total: 5, byKind: { terminal: 2, note: 3 }, rootCanvas: 1 },
      mounts: [{ mountId: 'mount-123', rootPath: '/workspace/app' }],
    },
  ),
  examples: ['opencove project get --project "App"', 'opencove project get --fields nodes'],
  async execute({ invoke, options }) {
    const projectId = String(options.project)
    const listed = (await invoke('project.list', null)) as ListProjectsResult
    const project = listed.projects.find(candidate => candidate.id === projectId)
    if (!project) {
      throw new CliError(
        'project.not_found',
        1,
        `Project ${JSON.stringify(projectId)} was not found.`,
        'Run "opencove project list" to find available targets.',
      )
    }
    const [spaces, nodes, mounts] = (await Promise.all([
      invoke('space.list', { projectId }),
      invoke('node.list', { projectId }),
      invoke('mount.list', { projectId }),
    ])) as [ListSpacesResult, ListNodesResult, ListMountsResult]
    const byKind: Record<string, number> = {}
    for (const node of nodes.nodes as NodeSummary[]) {
      byKind[node.kind] = (byKind[node.kind] ?? 0) + 1
    }
    return {
      id: project.id,
      name: project.name,
      path: project.path,
      worktreesRoot: project.worktreesRoot,
      active: listed.activeProjectId === project.id,
      activeSpaceId: project.activeSpaceId,
      spaces: spaces.spaces.length,
      nodes: {
        total: nodes.nodes.length,
        byKind,
        rootCanvas: (nodes.nodes as NodeSummary[]).filter(node => !node.spaceId).length,
      },
      mounts: mounts.mounts.map(mount => ({
        mountId: mount.mountId,
        name: mount.name,
        rootPath: mount.rootPath,
        endpointId: mount.endpointId,
      })),
    }
  },
})
