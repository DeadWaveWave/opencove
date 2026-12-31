import type { Complete } from '../contracts/normalizedPersistedAppState'
import type {
  PersistedAgentNodeData,
  PersistedDocumentNodeData,
  PersistedImageNodeData,
  PersistedNodePayload,
  PersistedNoteNodeData,
  PersistedPluginNodeData,
  PersistedRoleNodeData,
  PersistedRoleRunRecord,
  PersistedTaskAgentSessionRecord,
  PersistedTaskNodeData,
  PersistedTerminalAgentSessionBinding,
  PersistedWebsiteNodeData,
  PersistedWorkspaceNodeKind,
} from '../contracts/persistedAppState'
import { normalizeFolderNodeData } from '../utils/folderNodeData'
import {
  normalizeAgentStatus,
  normalizeDirectory,
  normalizeDirectoryMode,
  normalizeLaunchMode,
  normalizeNodeFrame,
  normalizeOptionalNumber,
  normalizeOptionalString,
  normalizeProvider,
  normalizeRecordedProvider,
  normalizeRecordList,
  normalizeStringList,
  normalizeTaskPriority,
  normalizeTaskStatus,
  normalizeText,
} from './durableFields'
import {
  isCanvasImageMimeType,
  isPositiveFiniteNumber,
  isRecord,
} from './persistedStateValidationPrimitives'
import { clearResumeSessionBinding, isResumeSessionBindingVerified } from './resumeSessionBinding'

type PayloadRecord = Record<string, unknown>
type CompleteResumeBinding = { resumeSessionId: string | null; resumeSessionIdVerified: boolean }

/** An identity that was never confirmed cannot be resumed, so it is not durable state. */
export function normalizeResumeBinding(record: PayloadRecord): CompleteResumeBinding {
  const resumeSessionId = normalizeOptionalString(record.resumeSessionId)
  const resumeSessionIdVerified = record.resumeSessionIdVerified === true
  return isResumeSessionBindingVerified({ resumeSessionId, resumeSessionIdVerified })
    ? { resumeSessionId, resumeSessionIdVerified }
    : clearResumeSessionBinding()
}

/**
 * `ownedByWorker`: the Worker owns this conversation binding (see `managedClaudeResumeProjection`).
 * Its tuple is not ours to judge, so it passes through exactly as the Worker stored it.
 */
export function normalizeAgentPayload(
  value: unknown,
  ownedByWorker: boolean,
): Complete<PersistedAgentNodeData, 'agentFullAccess'> | null {
  if (!isRecord(value)) {
    return null
  }
  const provider = normalizeProvider(value.provider)
  const executionDirectory = normalizeDirectory(value.executionDirectory)
  if (!provider || !executionDirectory) {
    return null
  }
  const resumeBinding =
    ownedByWorker && provider === 'claude-code'
      ? {
          resumeSessionId: typeof value.resumeSessionId === 'string' ? value.resumeSessionId : null,
          resumeSessionIdVerified: value.resumeSessionIdVerified === true,
        }
      : normalizeResumeBinding(value)
  return {
    provider,
    prompt: normalizeText(value.prompt),
    model: normalizeOptionalString(value.model),
    effectiveModel: normalizeOptionalString(value.effectiveModel),
    launchMode: normalizeLaunchMode(value.launchMode),
    ...resumeBinding,
    executionDirectory,
    expectedDirectory: normalizeDirectory(value.expectedDirectory) ?? executionDirectory,
    directoryMode: normalizeDirectoryMode(value.directoryMode),
    customDirectory: normalizeDirectory(value.customDirectory),
    shouldCreateDirectory: value.shouldCreateDirectory === true,
    taskId: normalizeOptionalString(value.taskId),
    ...(typeof value.agentFullAccess === 'boolean'
      ? { agentFullAccess: value.agentFullAccess }
      : {}),
  }
}

/**
 * The agent of a terminal is durable only while its conversation can be resumed. The provider of an
 * unusable binding still tells which agent ran there, so it is returned as the hint.
 */
export function normalizeTerminalAgent(value: unknown): {
  binding: Complete<PersistedTerminalAgentSessionBinding> | null
  provider: PersistedTerminalAgentSessionBinding['provider'] | null
} {
  const provider = isRecord(value) ? normalizeProvider(value.provider) : null
  if (!isRecord(value) || !provider) {
    return { binding: null, provider: null }
  }
  const resumeBinding = normalizeResumeBinding(value)
  return {
    binding: resumeBinding.resumeSessionIdVerified ? { provider, ...resumeBinding } : null,
    provider,
  }
}

function normalizeTaskAgentSession(
  record: PayloadRecord,
): Complete<PersistedTaskAgentSessionRecord> | null {
  const id = normalizeOptionalString(record.id)
  const provider = normalizeRecordedProvider(record.provider)
  const prompt = normalizeOptionalString(record.prompt)
  const boundDirectory = normalizeDirectory(record.boundDirectory)
  const createdAt = normalizeOptionalString(record.createdAt)
  const lastRunAt = normalizeOptionalString(record.lastRunAt)
  if (!id || !provider || !prompt || !boundDirectory || !createdAt || !lastRunAt) {
    return null
  }
  return {
    id,
    provider,
    ...normalizeResumeBinding(record),
    prompt,
    model: normalizeOptionalString(record.model),
    effectiveModel: normalizeOptionalString(record.effectiveModel),
    boundDirectory,
    lastDirectory: normalizeDirectory(record.lastDirectory) ?? boundDirectory,
    createdAt,
    lastRunAt,
    endedAt: normalizeOptionalString(record.endedAt),
    exitCode: normalizeOptionalNumber(record.exitCode),
    status: normalizeAgentStatus(record.status) ?? 'exited',
  }
}

/** The fields of a task that an open window and an archived one share. */
export function normalizeTaskFields(record: PayloadRecord) {
  return {
    status: normalizeTaskStatus(record.status),
    priority: normalizeTaskPriority(record.priority),
    tags: normalizeStringList(record.tags),
    linkedAgentNodeId: normalizeOptionalString(record.linkedAgentNodeId),
    lastRunAt: normalizeOptionalString(record.lastRunAt),
    autoGeneratedTitle: record.autoGeneratedTitle === true,
    createdAt: normalizeOptionalString(record.createdAt),
    updatedAt: normalizeOptionalString(record.updatedAt),
  }
}

type CompleteTask = Complete<Omit<PersistedTaskNodeData, 'agentSessions'>> & {
  agentSessions: Complete<PersistedTaskAgentSessionRecord>[]
}

function normalizeTask(record: PayloadRecord): CompleteTask | null {
  if (typeof record.requirement !== 'string') {
    return null
  }
  return {
    requirement: record.requirement.trim(),
    ...normalizeTaskFields(record),
    agentSessions: normalizeRecordList(record.agentSessions, normalizeTaskAgentSession, 50),
  }
}

function normalizeNote(record: PayloadRecord): Complete<PersistedNoteNodeData> {
  return { text: normalizeText(record.text) }
}

function normalizeRoleRun(record: PayloadRecord): Complete<PersistedRoleRunRecord> | null {
  const id = normalizeOptionalString(record.id)
  const createdAt = normalizeOptionalString(record.createdAt)
  if (!id || !createdAt) {
    return null
  }
  return {
    id,
    input: normalizeText(record.input),
    prompt: normalizeText(record.prompt),
    outputFormat: normalizeText(record.outputFormat),
    provider: normalizeRecordedProvider(record.provider),
    agentNodeId: normalizeOptionalString(record.agentNodeId),
    sessionId: normalizeOptionalString(record.sessionId),
    createdAt,
  }
}

type CompleteRole = Complete<Omit<PersistedRoleNodeData, 'runHistory'>> & {
  runHistory: Complete<PersistedRoleRunRecord>[]
}

function normalizeRole(record: PayloadRecord): CompleteRole | null {
  const roleId = normalizeOptionalString(record.roleId)
  const roleName = normalizeOptionalString(record.roleName)
  if (!roleId || !roleName) {
    return null
  }
  return {
    roleId,
    roleName,
    roleDescription: normalizeText(record.roleDescription),
    promptTemplate: normalizeText(record.promptTemplate),
    inputHint: normalizeText(record.inputHint),
    outputFormat: normalizeText(record.outputFormat),
    input: normalizeText(record.input),
    selectedProvider: normalizeProvider(record.selectedProvider),
    linkedAgentNodeId: normalizeOptionalString(record.linkedAgentNodeId),
    runHistory: normalizeRecordList(record.runHistory, normalizeRoleRun, 50),
    createdAt: normalizeOptionalString(record.createdAt),
    updatedAt: normalizeOptionalString(record.updatedAt),
  }
}

const CANVAS_IMAGE_ASSET_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function normalizeImageDimension(value: unknown): number | null {
  return isPositiveFiniteNumber(value) ? Math.round(value) || null : null
}

function normalizeImage(record: PayloadRecord): Complete<PersistedImageNodeData> | null {
  const assetId = normalizeOptionalString(record.assetId)
  const mimeType = normalizeOptionalString(record.mimeType)
  if (
    !assetId ||
    !CANVAS_IMAGE_ASSET_ID_PATTERN.test(assetId) ||
    !isCanvasImageMimeType(mimeType)
  ) {
    return null
  }
  return {
    assetId,
    mimeType,
    fileName: normalizeOptionalString(record.fileName),
    naturalWidth: normalizeImageDimension(record.naturalWidth),
    naturalHeight: normalizeImageDimension(record.naturalHeight),
  }
}

function normalizeDocument(record: PayloadRecord): Complete<PersistedDocumentNodeData> | null {
  const uri = normalizeOptionalString(record.uri)
  try {
    return uri && new URL(uri).protocol === 'file:' ? { uri } : null
  } catch {
    return null
  }
}

function normalizeWebsite(record: PayloadRecord): Complete<PersistedWebsiteNodeData> {
  const profileId = normalizeOptionalString(record.profileId)
  const sessionMode = normalizeOptionalString(record.sessionMode)
  const usesProfile = sessionMode === 'profile' && profileId !== null
  return {
    url: normalizeText(record.url).trim(),
    pinned: record.pinned === true,
    sessionMode: usesProfile ? 'profile' : sessionMode === 'incognito' ? 'incognito' : 'shared',
    profileId: usesProfile ? profileId : null,
    browserMode: record.browserMode === 'iframe' ? 'iframe' : 'native',
    isFullscreen: record.isFullscreen === true,
    previousFrame: normalizeNodeFrame(record.previousFrame),
  }
}

/** Fields this build does not know are kept: the plugin that owns them may not be installed here. */
function normalizePlugin(record: PayloadRecord): Complete<PersistedPluginNodeData> | null {
  const pluginId = normalizeOptionalString(record.pluginId)
  if (!pluginId) {
    return null
  }
  const { schemaVersion } = record
  return {
    ...record,
    pluginId,
    schemaVersion:
      typeof schemaVersion === 'number' && Number.isInteger(schemaVersion) && schemaVersion > 0
        ? schemaVersion
        : 1,
    repoPath: normalizeText(record.repoPath),
    mountId: typeof record.mountId === 'string' ? record.mountId : null,
  }
}

/** The `task` column by node kind. A new kind does not compile until its normal form is decided. */
const NODE_PAYLOAD_NORMALIZERS = {
  terminal: () => null,
  agent: () => null,
  task: normalizeTask,
  note: normalizeNote,
  role: normalizeRole,
  image: normalizeImage,
  document: normalizeDocument,
  folder: normalizeFolderNodeData,
  website: normalizeWebsite,
  plugin: normalizePlugin,
} satisfies Record<
  PersistedWorkspaceNodeKind,
  (record: PayloadRecord) => PersistedNodePayload | null
>

export type DurableNodePayload = ReturnType<
  (typeof NODE_PAYLOAD_NORMALIZERS)[PersistedWorkspaceNodeKind]
>

export function normalizeNodePayload(
  kind: PersistedWorkspaceNodeKind,
  value: unknown,
): DurableNodePayload {
  if (isRecord(value)) {
    return NODE_PAYLOAD_NORMALIZERS[kind](value)
  }
  // A website window always has a page state; every other kind may have lost its content.
  return kind === 'website' ? normalizeWebsite({}) : null
}
