import { isAgentProviderId } from '../contracts/dto/agent'
import { createAppError, type OpenCoveAppError } from '../errors/appError'
import type { NewerDocumentPart } from '../errors/newerDocumentError'
import { isArchiveNodeKind } from './persistedArchiveValidation'
import { isRecord, isWorkspaceNodeKind } from './persistedStateValidationPrimitives'
import { isRetiredAgentProvider } from './retiredAgentProviders'

/** A name, never a sentence: it comes from a document and goes into messages. */
const NAME = /^[A-Za-z][\w.-]{0,63}$/

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : []
}

function provider(value: unknown): unknown {
  return isRecord(value) ? value.provider : undefined
}

function agentsOfNode(node: Record<string, unknown>): unknown[] {
  const payload = isRecord(node.task) ? node.task : {}
  return [
    provider(node.agent),
    node.terminalProviderHint,
    provider(node.terminalAgentBinding),
    payload.selectedProvider,
    ...records(payload.agentSessions).map(provider),
    ...records(payload.runHistory).map(provider),
  ]
}

function isUnknownAgent(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    NAME.test(value) &&
    !isAgentProviderId(value) &&
    !isRetiredAgentProvider(value)
  )
}

function findUnknownPart(document: unknown): { part: NewerDocumentPart; name: string } | null {
  if (!isRecord(document)) {
    return null
  }
  for (const workspace of records(document.workspaces)) {
    const nodes = records(workspace.nodes)
    const archivedNodes = records(workspace.spaceArchiveRecords).flatMap(record =>
      records(record.nodes),
    )
    const windowType = [
      ...nodes.map(node => node.kind).filter(kind => !isWorkspaceNodeKind(kind)),
      ...archivedNodes.map(node => node.kind).filter(kind => !isArchiveNodeKind(kind)),
    ].find(kind => typeof kind === 'string' && NAME.test(kind))
    if (windowType) {
      return { part: 'windowType', name: windowType as string }
    }
    const agent = [...nodes.flatMap(agentsOfNode), ...archivedNodes.map(provider)].find(
      isUnknownAgent,
    )
    if (agent) {
      return { part: 'agent', name: agent }
    }
  }
  return null
}

/**
 * Why a client must refuse this document, when the reason is a window type or an agent that only a
 * newer version knows; null for every other reason. Call it for a document the validation refused.
 */
export function newerDocumentError(document: unknown): OpenCoveAppError | null {
  const unknown = findUnknownPart(document)
  if (!unknown) {
    return null
  }
  const settings = isRecord(document) ? document.settings : null
  const language = isRecord(settings) ? settings.language : null
  return createAppError('persistence.saved_by_newer_version', {
    params: { ...unknown, ...(typeof language === 'string' ? { language } : {}) },
  })
}
