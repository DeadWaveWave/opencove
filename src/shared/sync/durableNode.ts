import type { Complete } from '../contracts/normalizedPersistedAppState'
import type {
  PersistedAgentNodeData,
  PersistedNodeContract,
  PersistedTerminalAgentSessionBinding,
  PersistedWorkspaceNodeKind,
} from '../contracts/persistedAppState'
import { normalizeNodeLabelColorOverride } from '../types/labelColor'
import { normalizeNodeWorkerBinding } from '../types/nodeWorkerBinding'
import { resolveFileUriName } from '../utils/fileUriScope'
import {
  normalizeAgentStatus,
  normalizeDirectory,
  normalizeOptionalNumber,
  normalizeOptionalSortOrder,
  normalizeOptionalString,
  normalizeProvider,
  normalizeScrollback,
  normalizeTerminalGeometry,
  normalizeTerminalRuntimeKind,
} from './durableFields'
import {
  normalizeAgentPayload,
  normalizeNodePayload,
  normalizeTerminalAgent,
  type DurableNodePayload,
} from './durableNodePayload'
import { normalizeManagedClaudeResumeBindingOwnership } from './managedClaudeResumeProjection'
import { isFiniteNumber, isRecord, isWorkspaceNodeKind } from './persistedStateValidationPrimitives'
import { retireRemovedAgent } from './retiredAgentProviders'

/** `terminalAgentBinding` is how hydration presents a terminal's durable `agent`. */
export type DurableNode = Complete<
  Omit<PersistedNodeContract, 'agent' | 'sidebarSortOrder' | 'task' | 'terminalAgentBinding'>,
  'managedClaudeResumeBindingOwnership'
> & {
  sidebarSortOrder: number | undefined
  agent:
    | Complete<PersistedAgentNodeData, 'agentFullAccess'>
    | Complete<PersistedTerminalAgentSessionBinding>
    | null
  task: DurableNodePayload
}

/** Accepts the durable and the hydrated form of a node; null when it has no place on a canvas. */
export function normalizeDurableNode(stored: unknown): DurableNode | null {
  const value = retireRemovedAgent(stored)
  if (!isRecord(value) || !isRecord(value.position)) {
    return null
  }
  const id = normalizeOptionalString(value.id)
  const { title, width, height } = value
  const { x, y } = value.position
  if (
    !id ||
    typeof title !== 'string' ||
    !isFiniteNumber(width) ||
    !isFiniteNumber(height) ||
    !isFiniteNumber(x) ||
    !isFiniteNumber(y)
  ) {
    return null
  }
  const kind: PersistedWorkspaceNodeKind = isWorkspaceNodeKind(value.kind) ? value.kind : 'terminal'
  const task = normalizeNodePayload(kind, value.task)
  if (kind === 'folder' && !task) {
    return null
  }
  const ownership = normalizeManagedClaudeResumeBindingOwnership(
    value.managedClaudeResumeBindingOwnership,
  )
  const terminalAgent =
    kind === 'terminal' ? normalizeTerminalAgent(value.terminalAgentBinding ?? value.agent) : null
  return {
    id,
    sessionId: normalizeOptionalString(value.sessionId),
    // A folder window is always named after its folder.
    title: task && 'rootUri' in task ? resolveFileUriName(task.uri, title) : title,
    titlePinnedByUser: value.titlePinnedByUser === true,
    titleIsLiteral: value.titleIsLiteral === true,
    position: { x, y },
    width,
    height,
    kind,
    profileId: normalizeOptionalString(value.profileId),
    runtimeKind: normalizeTerminalRuntimeKind(value.runtimeKind),
    terminalGeometry: normalizeTerminalGeometry(value.terminalGeometry),
    workerBinding: normalizeNodeWorkerBinding(value.workerBinding),
    ...(ownership ? { managedClaudeResumeBindingOwnership: ownership } : {}),
    terminalProviderHint:
      normalizeProvider(value.terminalProviderHint) ?? terminalAgent?.provider ?? null,
    labelColorOverride: normalizeNodeLabelColorOverride(value.labelColorOverride),
    sidebarSortOrder:
      kind === 'agent' ? normalizeOptionalSortOrder(value.sidebarSortOrder) : undefined,
    status: normalizeAgentStatus(value.status),
    startedAt: normalizeOptionalString(value.startedAt),
    endedAt: normalizeOptionalString(value.endedAt),
    exitCode: normalizeOptionalNumber(value.exitCode),
    lastError: normalizeOptionalString(value.lastError),
    scrollback: normalizeScrollback(value.scrollback),
    executionDirectory: normalizeDirectory(value.executionDirectory),
    expectedDirectory: normalizeDirectory(value.expectedDirectory),
    agent:
      kind === 'agent'
        ? normalizeAgentPayload(value.agent, ownership !== null)
        : (terminalAgent?.binding ?? null),
    task,
  }
}
