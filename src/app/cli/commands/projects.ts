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
import { isAbsolute, resolve } from 'node:path'
import { shellWord } from '../core/shellWord'

export const projectAddCommand = defineCommand({
  path: ['project', 'add'],
  summary: 'Add a local directory as a project',
  description:
    'The path must be an existing directory on the Worker; a relative path is resolved from your working directory. A project at the same path is reused with its own name (a different --name is reported, not applied). Needs the Operator agent control level.',
  connect: true,
  operation: 'project.add',
  quietIdPath: 'id',
  options: {
    path: {
      type: 'string',
      valueName: 'dir',
      description: 'Directory to add (relative to your working directory)',
      required: true,
    },
    name: {
      type: 'string',
      valueName: 'name',
      description: 'Project name (default: the directory name)',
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
  examples: ['opencove project add --path /workspace/app --name App'],
  buildInput: ({ options: o }) => {
    if (typeof o.path !== 'string' || !o.path.trim()) {
      usage('--path must not be blank')
    }
    if (o.name !== undefined && !String(o.name).trim()) {
      usage('--name must not be blank')
    }
    const given = String(o.path)
    return { path: isAbsolute(given.trim()) ? given : resolve(process.cwd(), given), name: o.name }
  },
  async execute({ invoke, input, io, options }) {
    const result = (await invoke('project.add', input)) as AddProjectResult
    if (!result.project) {
      throw new CliError(
        'cli.result_unavailable',
        1,
        'The project was added, but this Worker did not return its details.',
        'Find it in the project list. Do not repeat the add command.',
        undefined,
        undefined,
        ['opencove project list'],
      )
    }
    const asked = typeof options.name === 'string' ? options.name.trim() : undefined
    if (asked && result.project.name !== asked) {
      io.stderr.write(
        `Notice: a project at this path already exists as ${JSON.stringify(result.project.name)}; --name was not applied. To rename it: opencove project rename --project ${shellWord(result.project.id)} --name ${shellWord(asked)}\n`,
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
  summary: 'Rename a project in OpenCove; the folder on disk keeps its name',
  description: 'A blank name is refused; the same name is changed: false.',
  connect: true,
  operation: 'project.rename',
  requireOperationDiscovery: true,
  options: {
    project: projectOption('Project to rename', true),
    name: { type: 'string', valueName: 'text', required: true, description: 'New name' },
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
    'opencove project rename --name App',
    'opencove project rename --project project-123 --name Review',
  ],
  buildInput: ({ options: o }) => {
    if (typeof o.name !== 'string' || !o.name.trim()) {
      usage('--name must not be blank')
    }
    return { projectId: o.project, name: o.name }
  },
})

/** `would remove project "App" and stop 2 running sessions ("Tests", "Server")`. */
function projectRemoveClause(value: unknown): string | undefined {
  const result = value as Partial<RemoveProjectResult> | null
  if (!result || typeof result.name !== 'string') {
    return undefined
  }
  const running = (result.scope?.sessions ?? []).filter(session => session.live && !session.kept)
  const removal = `would remove project ${JSON.stringify(result.name)}`
  if (!running.length) {
    return `${removal}; no session is running`
  }
  const titles = running.slice(0, 3).map(session => JSON.stringify(session.title))
  const more = running.length > 3 ? ` and ${running.length - 3} more` : ''
  return `${removal} and stop ${running.length} running ${running.length === 1 ? 'session' : 'sessions'} (${titles.join(', ')}${more})`
}

export const projectRemoveCommand = defineCommand({
  path: ['project', 'remove'],
  summary: 'Remove a project from OpenCove and stop its sessions, as Remove project does',
  description:
    'Removes at once and cannot be undone; --dry-run first reports the Spaces, nodes, sessions and mounts in scope. Every terminal and agent session in it stops. Files on disk, mounts and approved folders are never touched; re-adding the folder creates a new, empty project.',
  connect: true,
  mutation: true,
  operation: 'project.remove',
  requireOperationDiscovery: true,
  dryRunClause: projectRemoveClause,
  options: {
    project: projectOption('Project to remove; there is no default', false),
    'dry-run': { type: 'boolean', description: 'Report what would change without writing' },
    'including-self': {
      type: 'boolean',
      description: 'Allow it to include your own node (ends your session)',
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
    'opencove project remove --project App --dry-run',
    'opencove project remove --project project-123',
  ],
  buildInput: ({ options: o }) => ({
    projectId: o.project,
    ...(o['dry-run'] === true ? { dryRun: true } : {}),
    ...(o['including-self'] === true ? { includingSelf: true } : {}),
  }),
  async execute({ invoke, input, io }) {
    const result = (await invoke('project.remove', input)) as RemoveProjectResult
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
  readOnly: true,
  summary: 'Show one project: path, Space and node counts, mounts',
  description: 'nodes.rootCanvas counts nodes outside every Space. For the layout use tree.',
  connect: true,
  options: { project: projectOption('Project to show', true) },
  render: declaredOutput(
    [
      'id',
      'name',
      'path',
      'worktreesRoot',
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
  examples: ['opencove project get', 'opencove project get --project App --fields nodes'],
  async execute({ invoke, options }) {
    const projectId = String(options.project)
    const listed = (await invoke('project.list', null)) as ListProjectsResult
    const project = listed.projects.find(candidate => candidate.id === projectId)
    if (!project) {
      throw new CliError(
        'project.not_found',
        1,
        `Project ${JSON.stringify(projectId)} was not found.`,
        undefined,
        undefined,
        undefined,
        ['opencove project list'],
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
