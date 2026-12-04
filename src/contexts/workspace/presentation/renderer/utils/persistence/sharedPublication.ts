import { stripPersistedAppViewState } from '@shared/sync/canonicalizePersistedAppState'
import { classifyWriteResult } from '@shared/sync/persistenceWriteOutcome'
import { createAppErrorDescriptor } from '@shared/errors/appError'
import type { PersistedAppState } from '../../types'
import type { PersistWriteResult } from './types'
import { PERSISTED_APP_STATE_FORMAT_VERSION } from './constants'
import { enqueuePublication } from './publicationQueue'
import { getPersistencePort, publishLocalSyncWriteRevision } from './port'
import { publishSharedState } from './reconcilePublication'
import { requestCanonicalRefresh } from './canonicalRefresh'
import { nextPublicationRetry, type RetryableWriteFailure } from './publicationRetry'
import {
  getPublicationConnectionError,
  content,
  persistenceScope,
  getSyncedPersistedState,
  getAcceptedRevision,
  getPendingPublication,
  recordPendingPublication,
  attachPendingRetry,
  acceptPublicationBase,
  rememberRetiredManagedNode,
  isPublicationBlocked,
  retainBlockedPublicationDraft,
} from './publicationState'

/** Shared publication and acknowledgement never own client-local view preferences. */
function unavailableResult(): PersistWriteResult {
  return {
    ok: false,
    reason: 'unavailable',
    error: createAppErrorDescriptor('persistence.unavailable'),
  }
}
export function consumeResult(
  result: PersistWriteResult,
  state: PersistedAppState,
  generation: number,
  ancestorRaw: string | null,
  submittedRaw?: string,
  presentationRaw?: string,
  /**
   * The full shared candidate that retry and stall compare; null for a failed variant that a
   * smaller variant of the same publication still retries. Defaults to `state`.
   */
  retryRaw?: string | null,
): PersistWriteResult {
  // Idempotent: an undefined outcome is decided here, before any branch looks at it.
  result = classifyWriteResult(result)
  if (persistenceScope() !== generation) {
    return result
  }
  const raw = content(state)
  if (result.ok) {
    if (result.corrected || result.merged || result.uncertain) {
      recordPendingPublication(
        {
          candidateRaw: raw,
          ancestorRaw: presentationRaw ?? raw,
          minimumRevision: result.revision ?? null,
          kind: result.uncertain ? 'uncertain-refresh' : 'committed-refresh',
        },
        generation,
      )
      return { ...result, merged: true }
    }
    if (getAcceptedRevision() === null || (result.revision ?? 0) >= getAcceptedRevision()!) {
      if (acceptPublicationBase(state, result.revision ?? null)) {
        publishLocalSyncWriteRevision(result.revision)
      } else {
        // A newer refresh floor can forbid acknowledgement while this commit still
        // establishes the ancestor for edits made after its submission.
        recordPendingPublication(
          {
            candidateRaw: raw,
            ancestorRaw: presentationRaw ?? raw,
            minimumRevision: result.revision ?? null,
            kind: 'committed-refresh',
          },
          generation,
        )
      }
    }
  } else if (result.error.code === 'persistence.owned_node_identity_conflict') {
    const details = result.error.details as { nodeId?: string; reason?: string } | undefined
    if (details?.reason === 'retired' && details.nodeId) {
      rememberRetiredManagedNode(details.nodeId)
    }
    recordPendingPublication(
      { candidateRaw: raw, ancestorRaw, minimumRevision: null, kind: 'rejected-rebase' },
      generation,
    )
  } else if ((result.outcome ?? 'unknown') === 'unknown') {
    recordPendingPublication(
      {
        candidateRaw: raw,
        ancestorRaw,
        minimumRevision: null,
        kind: 'uncertain-refresh',
        unknownOutcome: true,
        draftRaw: raw,
        submittedRaw,
        ...(presentationRaw ? { presentationRaw } : {}),
      },
      generation,
    )
  } else if (retryRaw !== null && !isPublicationBlocked()) {
    const candidateRaw = retryRaw ?? raw
    const failure: RetryableWriteFailure = {
      ...result,
      outcome: result.outcome === 'notSubmitted' ? 'notSubmitted' : 'rejected',
    }
    // Every other failure leaves an unconfirmed local delta. It stays pending and is rebased onto
    // each snapshot the client pulls; the retry state decides when it is published again.
    const previous = getPendingPublication()
    const retry = nextPublicationRetry(previous?.retry, failure, candidateRaw)
    if (previous && previous.kind !== 'rejected-rebase') {
      attachPendingRetry(retry, generation)
    } else {
      recordPendingPublication(
        {
          candidateRaw,
          ancestorRaw: previous?.ancestorRaw ?? ancestorRaw,
          minimumRevision: null,
          kind: 'rejected-rebase',
          retry,
        },
        generation,
      )
    }
  }
  return result
}
export async function writeSharedPersistedState(
  state: PersistedAppState,
  allowEmpty = false,
): Promise<PersistWriteResult> {
  return enqueuePublication(() => publishPersistedState(state, allowEmpty))
}
async function publishPersistedState(
  state: PersistedAppState,
  allowEmpty: boolean,
): Promise<PersistWriteResult> {
  const port = getPersistencePort()
  if (!port) {
    return unavailableResult()
  }
  const connectionError = getPublicationConnectionError()
  if (connectionError) {
    return { ok: false, reason: 'unavailable', outcome: 'notSubmitted', error: connectionError }
  }
  const generation = persistenceScope()
  const normalized = { ...state, formatVersion: PERSISTED_APP_STATE_FORMAT_VERSION }
  const shared = stripPersistedAppViewState(normalized)
  const raw = content(shared)
  const base = getSyncedPersistedState()
  const ancestorRaw = base ? content(base) : null
  const pending = getPendingPublication()
  const stalled = pending?.retry?.status === 'stalled' ? pending.retry : null
  if (stalled && stalled.candidateRaw === raw && !isPublicationBlocked(pending)) {
    // Nothing changed since the publication stalled: report the same failure, not a success.
    return stalled.failure
  }
  // A retry pending is owed a publication even when the candidate is unchanged.
  if (isPublicationBlocked(pending) || (!pending?.retry && pending?.candidateRaw === raw)) {
    if (isPublicationBlocked(pending)) {
      retainBlockedPublicationDraft(shared)
    }
    requestCanonicalRefresh({
      reason: 'merged',
      ...(typeof pending?.minimumRevision === 'number'
        ? { minimumRevision: pending.minimumRevision }
        : {}),
    })
    return isPublicationBlocked(pending)
      ? {
          ok: false,
          reason: 'io',
          outcome: 'unknown',
          error: createAppErrorDescriptor('persistence.io_failed'),
        }
      : { ok: true, level: 'full', bytes: 0, merged: true }
  }
  if (!pending && ancestorRaw === raw) {
    return { ok: true, level: 'full', bytes: 0 }
  }
  const options = {
    baseRevision: getAcceptedRevision(),
    allowEmptyWorkspaceOverwrite: allowEmpty && shared.workspaces.length === 0,
  }
  const variants: [PersistedAppState, 'full' | 'no_scrollback' | 'settings_only'][] = [
    [shared, 'full'],
    [
      {
        ...shared,
        workspaces: shared.workspaces.map(workspace => ({
          ...workspace,
          nodes: workspace.nodes.map(node => ({ ...node, scrollback: null })),
        })),
      },
      'no_scrollback',
    ],
    [{ ...shared, workspaces: [], activeWorkspaceId: shared.activeWorkspaceId }, 'settings_only'],
  ]
  for (const [index, [candidate, level]] of variants.entries()) {
    const attempt = await publishSharedState(port, candidate, pending, options)
    const consumed = consumeResult(
      classifyWriteResult(attempt.result),
      candidate,
      generation,
      attempt.submission?.ancestorRaw ?? ancestorRaw,
      attempt.submission ? content(attempt.submission.state) : undefined,
      undefined,
      isQuotaLike(attempt.result) && index < variants.length - 1 ? null : raw,
    )
    if (consumed.ok) {
      return { ...consumed, level }
    }
    if (consumed.reason !== 'quota' && consumed.reason !== 'payload_too_large') {
      return consumed
    }
  }
  return unavailableResult()
}
function isQuotaLike(result: PersistWriteResult): boolean {
  return !result.ok && (result.reason === 'quota' || result.reason === 'payload_too_large')
}
export function markPersistedStateAsSynced(
  state: PersistedAppState,
  revision: number | null = null,
): void {
  persistenceScope()
  // Canonical acknowledgements can contain shared view placeholders. Only local
  // publication/capture owns view persistence; accepting a base must never overwrite it.
  acceptPublicationBase(stripPersistedAppViewState(state), revision)
}
