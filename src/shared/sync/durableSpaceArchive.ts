import type {
  Complete,
  NormalizedPersistedSpaceArchiveGitSnapshot,
  NormalizedPersistedSpaceArchiveNodeSnapshot,
  NormalizedPersistedSpaceArchiveRecord,
  NormalizedPersistedSpaceArchiveSpaceSnapshot,
} from '../contracts/normalizedPersistedAppState'
import type { GitHubPullRequestSummary } from '../contracts/dto'
import type { PersistedSpaceArchiveRecord } from '../contracts/persistedAppState'
import { normalizeLabelColor, normalizeNodeLabelColorOverride } from '../types/labelColor'
import { isSpaceBoundaryEmpty, normalizeSpaceBoundary } from '../types/spaceBoundary'
import {
  normalizeAgentStatus,
  normalizeDirectory,
  normalizeDirectoryMode,
  normalizeLaunchMode,
  normalizeNodeFrame,
  normalizeOptionalNumber,
  normalizeOptionalString,
  normalizeRecordedProvider,
  normalizeRecordList,
  normalizeRect,
  normalizeStringList,
  normalizeTerminalRuntimeKind,
  normalizeText,
} from './durableFields'
import { normalizeResumeBinding, normalizeTaskFields } from './durableNodePayload'
import { isFiniteNumber, isRecord } from './persistedStateValidationPrimitives'

type ArchiveKind = NormalizedPersistedSpaceArchiveNodeSnapshot['kind']
type SnapshotOf<Kind extends ArchiveKind> = Extract<
  NormalizedPersistedSpaceArchiveNodeSnapshot,
  { kind: Kind }
>
type SnapshotBase = Pick<SnapshotOf<'note'>, 'id' | 'title' | 'frame' | 'labelColorOverride'>
type ArchiveRecordInput = Record<string, unknown>

function normalizeRunFields(record: ArchiveRecordInput) {
  return {
    executionDirectory: normalizeDirectory(record.executionDirectory),
    expectedDirectory: normalizeDirectory(record.expectedDirectory),
    startedAt: normalizeOptionalString(record.startedAt),
    endedAt: normalizeOptionalString(record.endedAt),
    exitCode: normalizeOptionalNumber(record.exitCode),
    lastError: normalizeOptionalString(record.lastError),
  }
}

/** One normal form per archived kind; a new kind does not compile until it has one. */
const ARCHIVE_NODE_NORMALIZERS: {
  [Kind in ArchiveKind]: (record: ArchiveRecordInput, base: SnapshotBase) => SnapshotOf<Kind> | null
} = {
  terminal: (record, base) => ({
    kind: 'terminal',
    ...base,
    runtimeKind: normalizeTerminalRuntimeKind(record.runtimeKind),
    ...normalizeRunFields(record),
  }),
  agent: (record, base) => {
    const provider = normalizeRecordedProvider(record.provider)
    return {
      kind: 'agent',
      ...base,
      status: normalizeAgentStatus(record.status),
      provider,
      prompt: normalizeText(record.prompt),
      model: normalizeOptionalString(record.model),
      effectiveModel: normalizeOptionalString(record.effectiveModel),
      launchMode: normalizeLaunchMode(record.launchMode),
      ...(provider ? normalizeResumeBinding(record) : { resumeSessionId: null }),
      directoryMode: normalizeDirectoryMode(record.directoryMode),
      customDirectory: normalizeDirectory(record.customDirectory),
      shouldCreateDirectory: record.shouldCreateDirectory === true,
      taskId: normalizeOptionalString(record.taskId),
      ...normalizeRunFields(record),
    }
  },
  task: (record, base) =>
    typeof record.requirement === 'string'
      ? {
          kind: 'task',
          ...base,
          requirement: record.requirement,
          ...normalizeTaskFields(record),
        }
      : null,
  note: (record, base) =>
    typeof record.text === 'string' ? { kind: 'note', ...base, text: record.text } : null,
  plugin: (record, base) => {
    const pluginId = normalizeOptionalString(record.pluginId)
    return pluginId
      ? {
          kind: 'plugin',
          ...base,
          pluginId,
          schemaVersion: isFiniteNumber(record.schemaVersion)
            ? Math.max(1, Math.floor(record.schemaVersion))
            : 1,
          repoPath: normalizeOptionalString(record.repoPath) ?? '',
          mountId: normalizeOptionalString(record.mountId),
        }
      : null
  },
}

function isArchiveKind(value: unknown): value is ArchiveKind {
  return typeof value === 'string' && Object.hasOwn(ARCHIVE_NODE_NORMALIZERS, value)
}

function normalizeArchiveNode(
  record: ArchiveRecordInput,
): NormalizedPersistedSpaceArchiveNodeSnapshot | null {
  const kind = normalizeOptionalString(record.kind)
  const id = normalizeOptionalString(record.id)
  if (!id || !isArchiveKind(kind)) {
    return null
  }
  return ARCHIVE_NODE_NORMALIZERS[kind](record, {
    id,
    title: normalizeText(record.title),
    frame: normalizeNodeFrame(record.frame),
    labelColorOverride: normalizeNodeLabelColorOverride(record.labelColorOverride),
  })
}

function normalizeArchivedSpace(
  record: ArchiveRecordInput,
  fallbackDirectory: string,
): NormalizedPersistedSpaceArchiveSpaceSnapshot | null {
  const id = normalizeOptionalString(record.id)
  if (!id || typeof record.name !== 'string') {
    return null
  }
  const boundary = normalizeSpaceBoundary(record.boundary)
  return {
    id,
    name: record.name,
    directoryPath: normalizeDirectory(record.directoryPath) ?? fallbackDirectory,
    targetMountId: normalizeOptionalString(record.targetMountId),
    parentSpaceId: normalizeOptionalString(record.parentSpaceId),
    boundary: isSpaceBoundaryEmpty(boundary) ? null : boundary,
    labelColor: normalizeLabelColor(record.labelColor),
    nodeIds: normalizeStringList(record.nodeIds),
    rect: normalizeRect(record.rect),
  }
}

function normalizePullRequest(value: unknown): GitHubPullRequestSummary | null {
  if (!isRecord(value) || !isRecord(value.ref)) {
    return null
  }
  const id = normalizeOptionalString(value.ref.id)
  const title = normalizeOptionalString(value.title)
  const { number, state } = value
  if (
    value.ref.kind !== 'pull_request' ||
    value.ref.providerId !== 'github' ||
    !id ||
    !title ||
    !isFiniteNumber(number) ||
    number === 0 ||
    (state !== 'open' && state !== 'closed' && state !== 'merged')
  ) {
    return null
  }
  return {
    ref: {
      providerId: 'github',
      kind: 'pull_request',
      id,
      url: normalizeOptionalString(value.ref.url),
    },
    number,
    title,
    state,
    isDraft: value.isDraft === true,
    authorLogin: normalizeOptionalString(value.authorLogin),
    updatedAt: normalizeOptionalString(value.updatedAt),
    baseRefName: normalizeOptionalString(value.baseRefName),
    headRefName: normalizeOptionalString(value.headRefName),
  }
}

function normalizeArchiveGit(value: unknown): NormalizedPersistedSpaceArchiveGitSnapshot | null {
  if (!isRecord(value)) {
    return null
  }
  return {
    worktreePath: normalizeDirectory(value.worktreePath),
    branch: normalizeOptionalString(value.branch),
    head: normalizeOptionalString(value.head),
    pullRequest: normalizePullRequest(value.pullRequest),
  }
}

function normalizeArchiveSubject(
  value: unknown,
  fallbackDirectory: string,
): Complete<PersistedSpaceArchiveRecord['space']> | null {
  if (!isRecord(value)) {
    return null
  }
  const id = normalizeOptionalString(value.id)
  if (!id || typeof value.name !== 'string') {
    return null
  }
  return {
    id,
    name: value.name,
    directoryPath: normalizeDirectory(value.directoryPath) ?? fallbackDirectory,
    labelColor: normalizeLabelColor(value.labelColor),
    rect: normalizeRect(value.rect),
  }
}

/** `fallbackDirectory` is where a Space without a directory of its own works. */
export function normalizeDurableSpaceArchive(
  record: ArchiveRecordInput,
  fallbackDirectory: string,
): NormalizedPersistedSpaceArchiveRecord | null {
  const id = normalizeOptionalString(record.id)
  const archivedAt = normalizeOptionalString(record.archivedAt)
  const space = normalizeArchiveSubject(record.space, fallbackDirectory)
  if (!id || !archivedAt || !space) {
    return null
  }
  const spaces = normalizeRecordList(record.spaces, item =>
    normalizeArchivedSpace(item, fallbackDirectory),
  )
  return {
    id,
    archivedAt,
    git: normalizeArchiveGit(record.git),
    space,
    ...(spaces.length > 0 ? { spaces } : {}),
    nodes: normalizeRecordList(record.nodes, normalizeArchiveNode),
  }
}
