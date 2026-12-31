import { turnReplyFields } from '../core/agentTurnComposition'
import { lineageFields, lineageFieldDescriptions } from '../core/nodeLineage'
import { agentMetadataFields } from '../core/agentMetadata'
import { declaredOutput, noResultOutput } from './declaredOutput'
import { nodeScopeFooter } from './listScope'
import type { RenderSpec } from '../core/command'
import type { GetNodeResult } from '../../../shared/contracts/dto/nodeControl'
import { usage } from '../core/errors'
import { kindWithArticle } from '../core/kindWording'
import { gitTableLine, type SpaceGitSummary } from './spaceGit'
const nodeFields = [
  'id',
  'kind',
  'title',
  'projectId',
  'spaceId',
  'frame',
  'frame.x',
  'frame.y',
  'frame.width',
  'frame.height',
  'status',
  'sessionId',
  'exitCode',
  'endedAt',
]
const spaceFields = [
  'id',
  'name',
  'directoryPath',
  'targetMountId',
  'parentSpaceId',
  'boundary',
  'rect',
  'rect.x',
  'rect.y',
  'rect.width',
  'rect.height',
  'sortOrder',
  'nodeIds',
  'nodes',
]
const dataFields = [
  'kind',
  'content',
  'text',
  'requirement',
  'status',
  'priority',
  'tags',
  'linkedAgentNodeId',
  'agentSessions',
  'url',
  'pinned',
  'sessionMode',
  'profileId',
  'provider',
  'prompt',
  'model',
  'effectiveModel',
  'executionDirectory',
  'expectedDirectory',
  'taskId',
  'runtimeKind',
  'endpointId',
  'path',
  'uri',
  'rootPath',
]
const summaryDataFields = [
  'kind',
  'status',
  'priority',
  'requirement',
  'tags',
  'url',
  'pinned',
  'sessionMode',
  'linkedAgentNodeId',
  'preview',
  'chars',
  'path',
]
const terminalRunFields = [
  'terminal',
  'terminal.state',
  'terminal.exitCode',
  'terminal.startedAt',
  'terminal.endedAt',
  'terminal.command',
]
const nodeSummaryMetadataFields = [
  ...agentMetadataFields,
  ...terminalRunFields,
  'taskNodeId',
  'data',
  ...summaryDataFields.map(field => `data.${field}`),
]
const spaceNodeFields = [...nodeFields, ...nodeSummaryMetadataFields].map(field => `nodes.${field}`)
/** Fields node get shows that node.list rows lack; a list reads them per node when selected. */
export const nodeDetailFields = [
  'labelColor',
  ...dataFields.filter(field => !summaryDataFields.includes(field)).map(field => `data.${field}`),
]
export const nodeListOutput: RenderSpec = {
  defaultLimit: 50,
  listKey: 'nodes',
  fields: [...nodeFields, ...lineageFields, ...nodeSummaryMetadataFields, ...nodeDetailFields],
  fieldDescriptions: lineageFieldDescriptions,
  columns: ['id', 'kind', 'title', 'state'],
  tableFields: { state: ['data.status', 'status'] },
  tableFooter: nodeScopeFooter,
  examples: [
    'opencove node list --fields id,data.status',
    '{"projectId":"p","spaceId":null,"nodes":[{"id":"n","data":{"status":"doing"}}]}',
  ],
}
export const nodeGetOutput: RenderSpec = {
  itemKey: 'node',
  fields: [
    ...nodeFields,
    ...lineageFields,
    'labelColor',
    'data',
    ...dataFields.map(f => `data.${f}`),
  ],
  fieldDescriptions: lineageFieldDescriptions,
  examples: ['--fields id,title', '{"node":{"id":"n","title":"Note"}}'],
}
/** The data field that is a node's text for -o text; a kind without one has no text. */
export const nodeTextField: Readonly<Record<string, 'text' | 'requirement'>> = {
  note: 'text',
  task: 'requirement',
}
/** -o text of node get: a note's text, a task's requirement; any other kind has none. */
export function nodeText(value: unknown): string {
  const node = (value as GetNodeResult).node
  const field = Object.hasOwn(nodeTextField, node.kind) ? nodeTextField[node.kind] : undefined
  const text = field ? (node.data as Record<string, unknown> | null)?.[field] : undefined
  if (typeof text !== 'string') {
    usage(
      `"${node.title || node.id}" is ${kindWithArticle(node.kind)}; -o text reads a note's text or a task's requirement.`,
    )
  }
  return text
}
const kindDataFields: Record<string, string[]> = {
  note: ['text'],
  task: ['requirement', 'status', 'priority', 'tags', 'linkedAgentNodeId'],
  website: ['url', 'pinned', 'sessionMode', 'profileId'],
  agent: [
    'provider',
    'prompt',
    'model',
    'effectiveModel',
    'executionDirectory',
    'expectedDirectory',
    'taskId',
  ],
  terminal: ['profileId', 'runtimeKind', 'executionDirectory', 'expectedDirectory', 'endpointId'],
  document: ['path', 'uri'],
  folder: ['path', 'uri', 'rootPath'],
}
/**
 * Spaces and loose nodes an automatic placement pushed aside, and the warnings a create carries
 * only when a push could not clear the overlap (top level of a create result).
 */
const pushedFields = [
  'pushed',
  'pushed.id',
  'pushed.kind',
  'pushed.title',
  'pushed.from',
  'pushed.to',
  'placement',
  'placement.side',
  'warnings',
]
export function nodeKindOutput(kind: string, create: boolean): RenderSpec {
  return {
    itemKey: 'node',
    ...(create
      ? { fieldDescriptions: lineageFieldDescriptions, projectedEnvelopeFields: pushedFields }
      : {}),
    fields: [
      ...nodeFields,
      ...(create ? lineageFields : []),
      'data',
      'data.kind',
      ...(create && kind === 'agent' ? turnReplyFields : []),
      ...kindDataFields[kind].map(field => `data.${field}`),
      ...(create ? pushedFields : []),
    ],
    examples: [
      '--fields id,title',
      JSON.stringify({
        ...(create ? { changed: true } : {}),
        revision: 1,
        ...(create ? { projectId: 'p', spaceId: 'space-123', pushed: [] } : {}),
        node: { id: 'n', title: kind[0].toUpperCase() + kind.slice(1) },
      }),
    ],
  }
}
export const projectListOutput: RenderSpec = {
  listKey: 'projects',
  examples: [
    'opencove project list --fields id,name',
    '{"projects":[{"id":"p","name":"Project"}]}',
  ],
  fields: ['id', 'name', 'path', 'worktreesRoot', 'activeSpaceId'],
  columns: ['id', 'name'],
}
export const spaceListOutput: RenderSpec = {
  listKey: 'spaces',
  examples: [
    'opencove space list --fields id,name',
    '{"projectId":"p","activeSpaceId":"s","spaces":[{"id":"s","name":"Main"}]}',
  ],
  fields: [...spaceFields, 'nodeCount', 'projectId', ...spaceNodeFields],
  columns: ['id', 'name', 'projectId'],
  envelopeFields: { projectId: 'projectId' },
}
const spaceGetColumns = ['id', 'name', 'directoryPath', 'nodeCount']
export const spaceGetOutput: RenderSpec = {
  itemKey: 'space',
  fields: [
    ...spaceFields,
    'projectId',
    'nodeCount',
    'childSpaces',
    ...spaceNodeFields,
    'git',
    'git.branch',
  ],
  columns: spaceGetColumns,
  tableColumns: value =>
    (value as { space?: { git?: unknown } }).space?.git === undefined
      ? spaceGetColumns
      : [...spaceGetColumns, 'git'],
  tableCell: (column, row) =>
    column === 'git' ? gitTableLine((row as { git?: SpaceGitSummary | null }).git) : undefined,
  examples: [
    'opencove space get --space s --fields id,nodes',
    '{"projectId":"p","space":{"id":"s","nodes":[]}}',
  ],
}

const endpointFields = [
  'endpointId',
  'kind',
  'displayName',
  'createdAt',
  'updatedAt',
  'access',
  'remote',
  'remote.hostname',
  'remote.port',
]
const mountFields = [
  'mountId',
  'projectId',
  'name',
  'sortOrder',
  'endpointId',
  'targetId',
  'rootPath',
  'rootUri',
  'createdAt',
  'updatedAt',
]

export const remoteOutputs: Record<string, RenderSpec> = {
  'endpoint.register': declaredOutput(
    endpointFields,
    { endpoint: { endpointId: 'remote' } },
    { itemKey: 'endpoint' },
  ),
  'endpoint.ping': declaredOutput(['ok', 'endpointId', 'now', 'pid'], { ok: true }),
  'endpoint.remove': declaredOutput(['removedMountCount'], { removedMountCount: 0 }),
  'mount.create': declaredOutput(mountFields, { mount: { mountId: 'm' } }, { itemKey: 'mount' }),
  'mount.remove': noResultOutput,
  'mountTarget.resolve': declaredOutput(
    ['mountId', 'projectId', 'endpointId', 'targetId', 'rootPath', 'rootUri'],
    { mountId: 'm' },
  ),
  'worktree.create': declaredOutput(
    ['path', 'head', 'branch'],
    {
      projectId: 'p',
      spaceId: 's',
      spaceDirectoryPath: '/repo',
      spaceName: 'Main',
      spaceRenamed: true,
      worktree: { path: '/repo' },
    },
    { itemKey: 'worktree' },
  ),
  'worktree.archive': declaredOutput(
    ['deletedBranchName', 'branchDeleteError', 'directoryCleanupError'],
    {
      projectId: 'p',
      spaceId: 's',
      spaceDirectoryPath: '/repo',
      removed: { deletedBranchName: 'branch' },
    },
    { itemKey: 'removed' },
  ),
  'session.launchAgent': declaredOutput(
    [
      'sessionId',
      'provider',
      'startedAt',
      'executionContext',
      'profileId',
      'runtimeKind',
      'resumeSessionId',
      'resumable',
      'effectiveModel',
      'command',
      'args',
    ],
    { sessionId: 's' },
  ),
  'session.kill': noResultOutput,
  'pty.spawnInMount': declaredOutput(['sessionId', 'profileId', 'runtimeKind'], { sessionId: 's' }),
  'endpoint.list': {
    listKey: 'endpoints',
    fields: endpointFields,
    examples: [
      'opencove endpoint list --fields endpointId',
      '{"endpoints":[{"endpointId":"local"}]}',
    ],
  },
  'mount.list': {
    listKey: 'mounts',
    fields: mountFields,
    examples: [
      'opencove mount list --project p --fields mountId,rootUri',
      '{"projectId":"p","mounts":[{"mountId":"m","rootUri":"file:///repo"}]}',
    ],
  },
  'worktree.list': {
    listKey: 'worktrees',
    fields: ['path', 'head', 'branch', 'spaces', 'spaces.id', 'spaces.name'],
    columns: ['branch', 'space', 'path', 'head'],
    tableCell: (column, row) => {
      const worktree = row as { head?: string | null; branch?: string | null; spaces?: unknown }
      const names = Array.isArray(worktree.spaces)
        ? worktree.spaces.map(space => (space as { name: string }).name)
        : []
      return column === 'space'
        ? names.join(', ') || '-'
        : column === 'head'
          ? (worktree.head?.slice(0, 7) ?? '-')
          : column === 'branch'
            ? (worktree.branch ?? '-')
            : undefined
    },
    tableFooter: (_value, count) => `${count} worktree${count === 1 ? '' : 's'}`,
    examples: [
      'opencove worktree list --fields path',
      '{"projectId":"p","repoPath":"/repo","worktreesRoot":"/trees","worktrees":[{"path":"/repo"}]}',
    ],
  },
  'session.get': {
    fields: [
      'sessionId',
      'provider',
      'startedAt',
      'cwd',
      'prompt',
      'model',
      'effectiveModel',
      'executionContext',
      'resumeSessionId',
      'resumable',
      'command',
      'args',
    ],
    examples: ['opencove session get --session s --fields sessionId', '{"sessionId":"s"}'],
  },
  'session.finalMessage': {
    fields: [
      'sessionId',
      'provider',
      'startedAt',
      'cwd',
      'resumeSessionId',
      'resumable',
      'message',
    ],
    examples: ['opencove session final --session s --fields message', '{"message":"Done"}'],
    text: value => (value as { message: string | null }).message ?? '',
  },
}

export const canvasFocusOutput = (kind: 'node' | 'space') =>
  declaredOutput(
    ['kind', 'nodeId', 'spaceId'],
    { projectId: 'p', target: { kind }, delivered: true, deliveredClientCount: 1, warnings: [] },
    { itemKey: 'target' },
  )

/** Creation keeps node-relative selectors; composed turn fields select the result envelope. */
export function createdAgentWaitOutput(): RenderSpec {
  return {
    ...nodeKindOutput('agent', true),
    projectedEnvelopeFields: [...turnReplyFields, ...pushedFields],
  }
}
