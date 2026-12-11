import type {
  CanvasNodeDetailDataDto,
  CanvasNodeDetailDto,
  CanvasNodeSummaryDto,
  ManagedCanvasNodeKind,
  ReadableCanvasNodeKind,
  NodeTaskPriority,
  NodeTaskStatus,
} from '../../../../shared/contracts/dto'
import { resolveTerminalRun } from '../../../terminal/domain'
import { toTaskAgentSessions } from './nodeTaskSessions'
import type {
  NodeControlNode,
  NodeControlTerminalRunObserver,
  NodeControlWorkspace,
} from './nodeControlState'

export const MANAGED_NODE_KINDS: ManagedCanvasNodeKind[] = [
  'note',
  'task',
  'website',
  'agent',
  'terminal',
]

export function isManagedNodeKind(value: unknown): value is ManagedCanvasNodeKind {
  return (
    value === 'note' ||
    value === 'task' ||
    value === 'website' ||
    value === 'agent' ||
    value === 'terminal'
  )
}

export function isReadableNodeKind(value: unknown): value is ReadableCanvasNodeKind {
  return (
    isManagedNodeKind(value) ||
    ['plugin', 'document', 'folder', 'image', 'role'].includes(String(value))
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function normalizeString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function normalizeOptionalString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function normalizeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value.filter((item): item is string => typeof item === 'string')
}

function normalizeTaskPriority(value: unknown): NodeTaskPriority {
  return value === 'low' || value === 'medium' || value === 'high' || value === 'urgent'
    ? value
    : 'medium'
}

function normalizeTaskStatus(value: unknown): NodeTaskStatus {
  return value === 'todo' || value === 'doing' || value === 'ai_done' || value === 'done'
    ? value
    : 'todo'
}

type CompactNodeData = {
  kind: string
  requirement?: string
  status?: NodeTaskStatus
  priority?: NodeTaskPriority
  tags?: string[]
  url?: string
  pinned?: boolean
  sessionMode?: 'shared' | 'incognito' | 'profile'
  linkedAgentNodeId?: string | null
  preview?: string
  chars?: number
}

/** Per-kind list summaries; kinds without an entry carry only their kind. */
const compactDataByKind: Partial<
  Record<string, (data: Record<string, unknown>) => Omit<CompactNodeData, 'kind'>>
> = {
  task: data => ({
    requirement: normalizeString(data.requirement),
    status: normalizeTaskStatus(data.status),
    priority: normalizeTaskPriority(data.priority),
    tags: normalizeStringArray(data.tags),
    linkedAgentNodeId: normalizeOptionalString(data.linkedAgentNodeId),
  }),
  website: data => {
    const { url, pinned, sessionMode } = toWebsiteData(data)
    return { url, pinned, sessionMode }
  },
  // A bounded preview, never the text: lists stay small whatever a note holds.
  note: data => {
    const text = normalizeString(data.text)
    return { preview: notePreview(text), chars: text.length }
  },
}

export function toCompactNodeData(node: { kind: unknown; task?: unknown }): CompactNodeData {
  const kind = typeof node.kind === 'string' ? node.kind : 'unknown'
  const data = isRecord(node.task) ? node.task : {}
  const compact = Object.hasOwn(compactDataByKind, kind) ? compactDataByKind[kind] : undefined
  return { kind, ...compact?.(data) }
}

const NOTE_PREVIEW_MAX = 80

/** The first non-empty line of a note, bounded; never scans past that line. */
function notePreview(text: string): string {
  const start = text.search(/\S/)
  if (start < 0) {
    return ''
  }
  const newline = text.indexOf('\n', start)
  const end = Math.min(newline < 0 ? text.length : newline, start + NOTE_PREVIEW_MAX * 2)
  const line = text.slice(start, end).trim()
  return line.length > NOTE_PREVIEW_MAX ? line.slice(0, NOTE_PREVIEW_MAX - 1).trimEnd() + '…' : line
}

function resolveNodeSpaceId(workspace: NodeControlWorkspace, nodeId: string): string | null {
  return workspace.spaces.find(space => space.nodeIds.includes(nodeId))?.id ?? null
}

type NodeDtoOptions = {
  node: NodeControlNode
  workspace: NodeControlWorkspace
  spaceId?: string | null
  /** Adds the terminal run record; omitted, terminal summaries carry no `terminal`. */
  observeTerminalRun?: NodeControlTerminalRunObserver
}

function terminalRunFields(node: NodeControlNode, observe?: NodeControlTerminalRunObserver) {
  if (!observe || node.kind !== 'terminal') {
    return {}
  }
  const observed = node.sessionId ? observe(node.id, node.sessionId) : null
  return {
    terminal: resolveTerminalRun(node, observed?.session ?? null, observed?.command ?? null),
  }
}

function toNodeSummaryBase(options: NodeDtoOptions): CanvasNodeSummaryDto {
  const spaceId = options.spaceId ?? resolveNodeSpaceId(options.workspace, options.node.id)
  return {
    data: toCompactNodeData(options.node),
    id: options.node.id,
    kind: isReadableNodeKind(options.node.kind) ? options.node.kind : 'terminal',
    title: options.node.title,
    projectId: options.workspace.id,
    spaceId,
    frame: {
      x: options.node.position.x,
      y: options.node.position.y,
      width: options.node.width,
      height: options.node.height,
    },
    ...(options.node.status !== null ? { status: options.node.status } : {}),
    ...(options.node.sessionId !== null ? { sessionId: options.node.sessionId } : {}),
    ...(typeof options.node.exitCode === 'number' ? { exitCode: options.node.exitCode } : {}),
    ...(options.node.endedAt ? { endedAt: options.node.endedAt } : {}),
    ...terminalRunFields(options.node, options.observeTerminalRun),
  }
}

function toWebsiteData(task: unknown): Extract<CanvasNodeDetailDataDto, { kind: 'website' }> {
  const website = isRecord(task) ? task : {}
  const sessionMode: 'shared' | 'incognito' | 'profile' =
    website.sessionMode === 'incognito' || website.sessionMode === 'profile'
      ? website.sessionMode
      : 'shared'
  const profileId = sessionMode === 'profile' ? normalizeOptionalString(website.profileId) : null
  return {
    kind: 'website',
    url: normalizeString(website.url),
    pinned: website.pinned === true,
    sessionMode: profileId ? sessionMode : sessionMode === 'profile' ? 'shared' : sessionMode,
    profileId,
  }
}

function toNodeData(node: NodeControlNode): CanvasNodeDetailDataDto {
  if (
    node.kind === 'plugin' ||
    node.kind === 'document' ||
    node.kind === 'folder' ||
    node.kind === 'image' ||
    node.kind === 'role'
  ) {
    return { kind: node.kind, content: node.task }
  }
  if (node.kind === 'note') {
    const note = isRecord(node.task) ? node.task : {}
    return {
      kind: 'note',
      text: normalizeString(note.text),
    }
  }

  if (node.kind === 'task') {
    const task = isRecord(node.task) ? node.task : {}
    return {
      kind: 'task',
      requirement: normalizeString(task.requirement),
      status: normalizeTaskStatus(task.status),
      priority: normalizeTaskPriority(task.priority),
      tags: normalizeStringArray(task.tags),
      linkedAgentNodeId: normalizeOptionalString(task.linkedAgentNodeId),
      agentSessions: toTaskAgentSessions(task.agentSessions),
    }
  }

  if (node.kind === 'website') {
    return toWebsiteData(node.task)
  }

  if (node.kind === 'agent') {
    const agent = isRecord(node.agent) ? node.agent : {}
    return {
      kind: 'agent',
      provider: normalizeOptionalString(agent.provider),
      prompt: normalizeString(agent.prompt),
      model: normalizeOptionalString(agent.model),
      effectiveModel: normalizeOptionalString(agent.effectiveModel),
      executionDirectory: normalizeOptionalString(
        agent.executionDirectory ?? node.executionDirectory,
      ),
      expectedDirectory: normalizeOptionalString(agent.expectedDirectory ?? node.expectedDirectory),
      taskId: normalizeOptionalString(agent.taskId),
    }
  }

  return {
    kind: 'terminal',
    profileId: normalizeOptionalString(node.profileId),
    runtimeKind:
      node.runtimeKind === 'posix' || node.runtimeKind === 'windows' || node.runtimeKind === 'wsl'
        ? node.runtimeKind
        : null,
    executionDirectory: normalizeOptionalString(node.executionDirectory),
    expectedDirectory: normalizeOptionalString(node.expectedDirectory),
  }
}

export function toCanvasNodeSummary(options: NodeDtoOptions): CanvasNodeSummaryDto {
  return toNodeSummaryBase(options)
}

export function toCanvasNodeDetail(options: NodeDtoOptions): CanvasNodeDetailDto {
  return {
    ...toNodeSummaryBase(options),
    data: toNodeData(options.node),
    // Present only when the node overrides its Space's label color.
    ...(options.node.labelColorOverride ? { labelColor: options.node.labelColorOverride } : {}),
  }
}

export function findNodeForNodeControl(
  workspaces: NodeControlWorkspace[],
  nodeId: string,
): {
  workspace: NodeControlWorkspace
  node: NodeControlNode
  spaceId: string | null
} | null {
  for (const workspace of workspaces) {
    const node = workspace.nodes.find(candidate => candidate.id === nodeId) ?? null
    if (!node || !isReadableNodeKind(node.kind)) {
      continue
    }

    return {
      workspace,
      node,
      spaceId: resolveNodeSpaceId(workspace, node.id),
    }
  }

  return null
}
