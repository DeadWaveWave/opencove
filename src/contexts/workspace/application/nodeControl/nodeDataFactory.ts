import { resolveLaunchedAgentResumeBinding } from '../../../agent/domain/agentResumeBinding'
import { randomUUID } from 'node:crypto'
import { AGENT_PROVIDER_IDS } from '../../../../shared/contracts/dto/agent'
import type {
  AgentProviderId,
  CanvasNodeFrameDto,
  ManagedCanvasNodeKind,
  NodeTaskPriority,
  NodeTaskStatus,
  WebsiteWindowSessionMode,
} from '../../../../shared/contracts/dto'
import { resolveWebsiteNavigationUrl } from '../../../../shared/utils/websiteUrl'
import { createAppError } from '../../../../shared/errors/appError'
import { resolveInitialAgentRuntimeStatus } from '../../../agent/domain/agentRuntimeStatus'
import { agentPromptTitle, buildAgentNodeTitle } from '../../domain/agentNodeTitle'
import { buildControlSurfaceAgentLaunchTitle } from '../../domain/controlSurfaceAgentLaunchTitle'
import {
  resolveCanonicalNodeMaxSize,
  resolveCanonicalNodeMinSize,
} from '../../domain/workspaceNodeSizing'
import type { NodeControlNode } from './nodeControlState'
import type { NodeWorkerBinding } from '../../../../shared/types/nodeWorkerBinding'
import { posix, win32 } from 'node:path'
import { toFileUri } from '../../../filesystem/domain'
import {
  filesystemNodePayload,
  filesystemNodeTitle,
  isFilesystemNodeKind,
  type FilesystemNodeKind,
} from '../../domain/filesystemCanvasNode'

export type NodeControlCreateData =
  | { kind: 'note'; text: string }
  | {
      kind: 'task'
      requirement: string
      priority: NodeTaskPriority
      tags: string[]
      status: NodeTaskStatus
    }
  | {
      kind: 'website'
      url: string
      pinned: boolean
      sessionMode: WebsiteWindowSessionMode
      profileId: string | null
    }
  | {
      kind: 'agent'
      prompt: string
      provider: AgentProviderId | null
      model: string | null
      agentFullAccess?: boolean
      taskNodeId?: string
    }
  | { kind: 'terminal'; shell: string | null; command: string | null; profileId: string | null }
  | {
      kind: FilesystemNodeKind
      path: string
      uri: string
      /** Folders, once the target is known: the highest directory the window may browse. */
      rootUri?: string
    }

export type FilesystemCreateData = Extract<NodeControlCreateData, { kind: FilesystemNodeKind }>

export function isFilesystemCreateData(data: NodeControlCreateData): data is FilesystemCreateData {
  return isFilesystemNodeKind(data.kind)
}

export interface AgentNodeRuntimeData {
  resumeSessionId?: string | null
  sessionId: string
  provider: AgentProviderId
  prompt: string
  model: string | null
  effectiveModel: string | null
  executionDirectory: string
  expectedDirectory: string | null
  startedAt: string
  profileId?: string | null
  runtimeKind?: string | null
  workerBinding: NodeWorkerBinding
}

export interface TerminalNodeRuntimeData {
  sessionId: string
  executionDirectory: string
  expectedDirectory: string | null
  startedAt: string
  profileId?: string | null
  runtimeKind?: string | null
  workerBinding: NodeWorkerBinding
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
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

  return [...new Set(value.map(normalizeOptionalString).filter(Boolean) as string[])].slice(0, 50)
}

function normalizeTaskPriority(value: unknown): NodeTaskPriority {
  if (value === null || value === undefined) {
    return 'medium'
  }
  if (value === 'low' || value === 'medium' || value === 'high' || value === 'urgent') {
    return value
  }
  throw createAppError('common.invalid_input', { debugMessage: 'Invalid task priority.' })
}

function normalizeTaskStatus(value: unknown): NodeTaskStatus {
  if (value === null || value === undefined) {
    return 'todo'
  }
  if (value === 'todo' || value === 'doing' || value === 'ai_done' || value === 'done') {
    return value
  }
  throw createAppError('common.invalid_input', { debugMessage: 'Invalid task status.' })
}

function normalizeSessionMode(value: unknown): WebsiteWindowSessionMode {
  if (value === null || value === undefined) {
    return 'shared'
  }
  if (value === 'shared' || value === 'incognito' || value === 'profile') {
    return value
  }
  throw createAppError('common.invalid_input', { debugMessage: 'Invalid website session mode.' })
}

function normalizeAgentProvider(value: unknown): AgentProviderId | null {
  if (value === null || value === undefined) {
    return null
  }
  if (typeof value === 'string' && value.trim().length === 0) {
    return null
  }
  const normalized = typeof value === 'string' ? value.trim() : value
  const provider = AGENT_PROVIDER_IDS.find(id => id === normalized)
  if (provider) {
    return provider
  }
  throw createAppError('common.invalid_input', { debugMessage: 'Invalid agent provider.' })
}

/**
 * An absolute path on the filesystem the node shows (this Worker's or a mount's); the CLI
 * resolves relative paths before sending. It is normalized with its own flavour, never with this
 * host's rules: a POSIX path stays POSIX on a Windows Worker and a Windows path stays Windows.
 */
function normalizeFilesystemPath(
  kind: FilesystemNodeKind,
  value: unknown,
): { path: string; uri: string } {
  // Taken as written: a space at either end of the last segment is part of the name, so
  // '/repo/notes.md ' and '/repo/notes.md' are two files. Only an empty value is refused.
  const raw = typeof value === 'string' ? value : ''
  // Windows: a drive (`C:\`, `C:/`) or a backslash root (`\\server\share`, `\dir`).
  const windows = /^[a-zA-Z]:[\\/]/.test(raw) || raw.startsWith('\\')
  if (!raw || !(windows || posix.isAbsolute(raw))) {
    throw createAppError('common.invalid_input', {
      debugMessage: `node.create ${kind} requires data.path, an absolute path.`,
    })
  }
  const path = windows ? win32.normalize(raw) : posix.normalize(raw)
  return { path, uri: toFileUri(path) }
}

export function normalizeCreateNodeData(
  kind: ManagedCanvasNodeKind,
  data: unknown,
): NodeControlCreateData {
  const record = isRecord(data) ? data : {}

  if (kind === 'note') {
    return { kind, text: typeof record.text === 'string' ? record.text : '' }
  }

  if (kind === 'task') {
    const requirement = normalizeOptionalString(record.requirement)
    if (!requirement) {
      throw createAppError('common.invalid_input', {
        debugMessage: 'node.create task requires data.requirement.',
      })
    }

    return {
      kind,
      requirement,
      priority: normalizeTaskPriority(record.priority),
      tags: normalizeStringArray(record.tags),
      status: normalizeTaskStatus(record.status),
    }
  }

  if (kind === 'website') {
    const rawUrl = normalizeOptionalString(record.url)
    if (!rawUrl) {
      throw createAppError('common.invalid_input', {
        debugMessage: 'node.create website requires data.url.',
      })
    }

    const resolved = resolveWebsiteNavigationUrl(rawUrl)
    if (!resolved.url) {
      throw createAppError('common.invalid_input', {
        debugMessage: resolved.error ?? 'Invalid website URL.',
      })
    }

    const sessionMode = normalizeSessionMode(record.sessionMode)
    const profileId = sessionMode === 'profile' ? normalizeOptionalString(record.profileId) : null

    return {
      kind,
      url: resolved.url,
      pinned: record.pinned === true,
      sessionMode: profileId ? 'profile' : sessionMode === 'profile' ? 'shared' : sessionMode,
      profileId,
    }
  }

  if (isFilesystemNodeKind(kind)) {
    return { kind, ...normalizeFilesystemPath(kind, record.path) }
  }

  if (kind === 'agent') {
    const taskNodeId = normalizeOptionalString(record.taskNodeId)
    if (record.taskNodeId !== undefined && taskNodeId === null) {
      throw createAppError('common.invalid_input', {
        debugMessage: 'node.create agent data.taskNodeId must be a non-empty string.',
      })
    }
    if (record.agentFullAccess !== undefined && typeof record.agentFullAccess !== 'boolean') {
      throw createAppError('common.invalid_input', {
        debugMessage: 'node.create agent data.agentFullAccess must be a boolean.',
      })
    }
    return {
      kind,
      prompt: typeof record.prompt === 'string' ? record.prompt : '',
      provider: normalizeAgentProvider(record.provider),
      model: normalizeOptionalString(record.model),
      ...(taskNodeId === null ? {} : { taskNodeId }),
      ...(record.agentFullAccess === undefined ? {} : { agentFullAccess: record.agentFullAccess }),
    }
  }

  return {
    kind,
    shell: normalizeOptionalString(record.shell),
    command: normalizeOptionalString(record.command),
    profileId: normalizeOptionalString(record.profileId),
  }
}

export function normalizeUpdateNodeData(_kind: ManagedCanvasNodeKind, data: unknown): unknown {
  return isRecord(data) ? data : {}
}

export function resolveNodeTitle(options: {
  kind: ManagedCanvasNodeKind
  title?: string | null
  data: NodeControlCreateData
  agentRuntime?: AgentNodeRuntimeData | null
  /** Title of the task the agent is started for, when there is one. */
  taskTitle?: string | null
}): string {
  const title = normalizeOptionalString(options.title)
  if (title) {
    return title
  }

  if (options.kind === 'task' && options.data.kind === 'task') {
    return options.data.requirement.slice(0, 80) || 'Task'
  }

  if (options.kind === 'website' && options.data.kind === 'website') {
    return options.data.url
  }

  if (options.kind === 'agent') {
    const taskTitle = normalizeOptionalString(options.taskTitle)
    if (taskTitle) {
      // What Run agent on the canvas writes: a task's agent is named after the task.
      return buildAgentNodeTitle(options.agentRuntime?.provider ?? 'codex', taskTitle)
    }

    const promptTitle =
      options.data.kind === 'agent' ? agentPromptTitle(options.data.prompt ?? '') : ''
    if (promptTitle.length > 0) {
      return promptTitle
    }

    const provider = options.agentRuntime?.provider ?? 'codex'
    const model = options.agentRuntime?.effectiveModel ?? options.agentRuntime?.model ?? null
    return buildControlSurfaceAgentLaunchTitle(provider, model)
  }

  if (options.kind === 'terminal') {
    return 'Terminal'
  }

  if (isFilesystemCreateData(options.data)) {
    return filesystemNodeTitle(options.data.uri, 'Document')
  }

  return 'Note'
}

export function clampFrameSize(options: {
  kind: ManagedCanvasNodeKind
  width: number
  height: number
}): { width: number; height: number } {
  const min = resolveCanonicalNodeMinSize(options.kind)
  const max = resolveCanonicalNodeMaxSize(options.kind)
  return {
    width: Math.max(min.width, Math.min(max.width, options.width)),
    height: Math.max(min.height, Math.min(max.height, options.height)),
  }
}

export function resolveCreateFrame(options: {
  kind: ManagedCanvasNodeKind
  size: { width: number; height: number }
  placement: { x: number; y: number }
  frame?: Partial<CanvasNodeFrameDto> | null
}): CanvasNodeFrameDto {
  const frame = options.frame ?? null
  const explicitWidth =
    typeof frame?.width === 'number' && Number.isFinite(frame.width) ? frame.width : null
  const explicitHeight =
    typeof frame?.height === 'number' && Number.isFinite(frame.height) ? frame.height : null
  const size = clampFrameSize({
    kind: options.kind,
    width: explicitWidth ?? options.size.width,
    height: explicitHeight ?? options.size.height,
  })

  return {
    x: typeof frame?.x === 'number' && Number.isFinite(frame.x) ? frame.x : options.placement.x,
    y: typeof frame?.y === 'number' && Number.isFinite(frame.y) ? frame.y : options.placement.y,
    width: size.width,
    height: size.height,
  }
}

export function makeNode(options: {
  id?: string
  kind: ManagedCanvasNodeKind
  title: string
  titlePinnedByUser?: boolean
  frame: CanvasNodeFrameDto
  data: NodeControlCreateData
  now: string
  agentRuntime?: AgentNodeRuntimeData | null
  terminalRuntime?: TerminalNodeRuntimeData | null
  /** Documents and folders: the filesystem the window reads. */
  workerBinding?: NodeWorkerBinding | null
}): NodeControlNode {
  const runtime = options.agentRuntime ?? options.terminalRuntime ?? null
  const kindData = isFilesystemCreateData(options.data)
    ? filesystemNodePayload(options.data)
    : options.data.kind === 'note'
      ? { text: options.data.text }
      : options.data.kind === 'task'
        ? {
            requirement: options.data.requirement,
            status: options.data.status,
            priority: options.data.priority,
            tags: options.data.tags,
            linkedAgentNodeId: null,
            agentSessions: [],
            lastRunAt: null,
            autoGeneratedTitle: !options.title.trim(),
            createdAt: options.now,
            updatedAt: options.now,
          }
        : options.data.kind === 'website'
          ? {
              url: options.data.url,
              pinned: options.data.pinned,
              sessionMode: options.data.sessionMode,
              profileId: options.data.profileId,
            }
          : null

  const agent =
    options.agentRuntime && options.data.kind === 'agent'
      ? {
          provider: options.agentRuntime.provider,
          prompt: options.agentRuntime.prompt,
          model: options.agentRuntime.model,
          effectiveModel: options.agentRuntime.effectiveModel,
          launchMode: 'new',
          ...resolveLaunchedAgentResumeBinding(
            options.agentRuntime.provider,
            'new',
            options.agentRuntime.resumeSessionId,
          ),
          executionDirectory: options.agentRuntime.executionDirectory,
          expectedDirectory:
            options.agentRuntime.expectedDirectory ?? options.agentRuntime.executionDirectory,
          directoryMode: 'workspace',
          customDirectory: null,
          shouldCreateDirectory: false,
          taskId: options.data.taskNodeId ?? null,
          ...(options.data.agentFullAccess === undefined
            ? {}
            : { agentFullAccess: options.data.agentFullAccess }),
        }
      : null

  return {
    id: options.id ?? randomUUID(),
    sessionId: runtime?.sessionId ?? null,
    title: options.title,
    titlePinnedByUser: options.titlePinnedByUser === true,
    titleIsLiteral: options.titlePinnedByUser === true,
    position: { x: options.frame.x, y: options.frame.y },
    width: options.frame.width,
    height: options.frame.height,
    kind: options.kind,
    profileId: runtime?.profileId ?? null,
    runtimeKind: runtime?.runtimeKind ?? null,
    workerBinding: runtime?.workerBinding ?? options.workerBinding ?? null,
    terminalProviderHint: null,
    labelColorOverride: null,
    status:
      options.agentRuntime && options.data.kind === 'agent'
        ? resolveInitialAgentRuntimeStatus(options.agentRuntime.prompt)
        : null,
    startedAt: runtime?.startedAt ?? (options.kind === 'note' ? options.now : null),
    endedAt: null,
    exitCode: null,
    lastError: null,
    executionDirectory:
      options.terminalRuntime?.executionDirectory ??
      options.agentRuntime?.executionDirectory ??
      null,
    expectedDirectory:
      options.terminalRuntime?.expectedDirectory ?? options.agentRuntime?.expectedDirectory ?? null,
    agent,
    task: kindData,
    scrollback: null,
  }
}

/** Kinds whose caller-given title is a fixed name (pinned), as a rename in the GUI pins it. */
const PINS_GIVEN_TITLE: Readonly<Record<string, true>> = { agent: true, terminal: true, note: true }

export function pinsGivenTitle(kind: string, title: string | null | undefined): boolean {
  return PINS_GIVEN_TITLE[kind] === true && Boolean(title?.trim())
}
