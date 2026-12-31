import {
  RevisionedSnapshotCache,
  writeRevisionedSnapshot,
} from '../../../../shared/sync/revisionedSnapshotCache'
import {
  persistenceWriteFailure,
  submitPersistenceWrite,
  classifyWriteResult,
} from '../../../../shared/sync/persistenceWriteOutcome'
import { isWorkerConnectionRefusal } from '../../../../shared/sync/workerConnectionRefusal'
import { Buffer } from 'node:buffer'
import type {
  AppErrorDescriptor,
  PersistWriteResult,
  ReadAgentNodePlaceholderScrollbackInput,
  WriteAppStateInput,
  WriteAgentNodePlaceholderScrollbackInput,
  WriteNodeScrollbackInput,
  WriteWorkspaceStateRawInput,
} from '../../../../shared/contracts/dto'
import { createAppError, createAppErrorDescriptor } from '../../../../shared/errors/appError'
import { mergePersistedAppStates } from '../../../../shared/sync/mergePersistedAppStates'
import { newerDocumentError } from '../../../../shared/sync/newerDocument'
import { mergeAgentSettings } from '../../../../contexts/settings/domain'
import { canonicalizePersistedAppState as normalizePersistedAppStateForMerge } from '../../../../shared/sync/canonicalizePersistedAppState'
import type { NormalizedPersistedAppStateContract } from '../../../../shared/contracts/normalizedPersistedAppState'
import {
  normalizeAgentSettings,
  type AgentSettings,
} from '../../../../contexts/settings/domain/agentSettings'
import type {
  PersistenceRecoveryReason,
  PersistenceStore,
} from '../../../../platform/persistence/sqlite/PersistenceStore'
import type { ControlSurfaceOperationKind } from '../../../../shared/contracts/controlSurface'
import {
  invokeControlSurface,
  type ControlSurfaceRemoteEndpoint,
  type ControlSurfaceRemoteEndpointResolver,
} from './controlSurfaceHttpClient'

type PersistenceStage = 'worker-store' | 'worker-envelope' | 'endpoint-unavailable' | 'transport'

function withStage(error: AppErrorDescriptor, stage: PersistenceStage): AppErrorDescriptor {
  return {
    ...error,
    details: {
      stage,
      ...(error.details && typeof error.details === 'object' ? error.details : {}),
    },
  }
}

function resolveIoFailure(
  error: unknown,
  outcome?: 'unknown' | 'notSubmitted',
  stage: PersistenceStage = 'transport',
): PersistWriteResult {
  return {
    ok: false,
    reason: 'io',
    ...(outcome ? { outcome } : {}),
    error: createAppErrorDescriptor('persistence.io_failed', {
      details: { stage },
      debugMessage:
        error instanceof Error ? `${error.name}: ${error.message}` : 'Remote persistence failed.',
    }),
  }
}

function isAppErrorDescriptor(value: unknown): value is AppErrorDescriptor {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }

  return typeof (value as { code?: unknown }).code === 'string'
}

function createRemoteReadUnavailableError(error: unknown, fallback: string) {
  const debugMessage = error instanceof Error ? `${error.name}: ${error.message}` : fallback
  return createAppError('persistence.unavailable', { debugMessage })
}

type RemotePersistedAppState = NormalizedPersistedAppStateContract<AgentSettings>

type RemoteAppStateSnapshot = {
  revision: number
  state: RemotePersistedAppState | null
  rawState: unknown | null
}

/**
 * Both sides of a merge use this: settings have a defined normal form, so a value that is still being
 * typed is normalized, never a reason to refuse the save. Only broken structure yields null.
 */
function normalizeAppState(value: unknown): RemotePersistedAppState | null {
  return normalizePersistedAppStateForMerge(value, normalizeAgentSettings)
}

function requireRemoteAppStateSnapshot(value: unknown): RemoteAppStateSnapshot {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw createRemoteReadUnavailableError(null, 'Remote persistence response was malformed.')
  }

  const record = value as Record<string, unknown>
  const state = record.state === null ? null : normalizeAppState(record.state)
  const newer = record.state !== null && state === null ? newerDocumentError(record.state) : null
  if (newer) {
    throw newer
  }
  if (
    typeof record.revision !== 'number' ||
    !Number.isSafeInteger(record.revision) ||
    record.revision < 0 ||
    (record.state !== null && state === null)
  ) {
    throw createRemoteReadUnavailableError(null, 'Remote persistence response was malformed.')
  }

  return { revision: record.revision, state, rawState: record.state }
}

async function invokeRequiredValueAtEndpoint<TResult>(
  endpoint: ControlSurfaceRemoteEndpoint,
  kind: ControlSurfaceOperationKind,
  id: string,
  payload: unknown,
): Promise<TResult> {
  const { result } = await invokeControlSurface(endpoint, { kind, id, payload }).catch(error => {
    throw createRemoteReadUnavailableError(error, 'Remote persistence transport failed.')
  })

  if (!result) {
    throw createRemoteReadUnavailableError(null, 'Remote persistence response unavailable.')
  }

  const resultRecord = result as unknown as {
    ok?: unknown
    error?: unknown
    value?: unknown
  }
  if (resultRecord.ok === false) {
    if (!isAppErrorDescriptor(resultRecord.error)) {
      throw createRemoteReadUnavailableError(null, 'Remote persistence response was malformed.')
    }
    throw createAppError(withStage(resultRecord.error, 'worker-envelope'))
  }
  if (resultRecord.ok !== true) {
    throw createRemoteReadUnavailableError(null, 'Remote persistence response was malformed.')
  }

  return resultRecord.value as TResult
}

async function invokeRequiredValue<TResult>(
  endpointResolver: ControlSurfaceRemoteEndpointResolver,
  kind: ControlSurfaceOperationKind,
  id: string,
  payload: unknown,
): Promise<TResult> {
  let endpoint: Awaited<ReturnType<ControlSurfaceRemoteEndpointResolver>>
  try {
    endpoint = await endpointResolver()
  } catch (error) {
    // The Worker is there and is refused: the reader shows why instead of "unavailable".
    throw isWorkerConnectionRefusal(error)
      ? error
      : createRemoteReadUnavailableError(error, 'Remote worker endpoint unavailable.')
  }

  if (!endpoint) {
    throw createRemoteReadUnavailableError(null, 'Remote worker endpoint unavailable.')
  }

  return await invokeRequiredValueAtEndpoint<TResult>(endpoint, kind, id, payload)
}

async function invokeValue<TResult>(
  endpointResolver: ControlSurfaceRemoteEndpointResolver,
  kind: ControlSurfaceOperationKind,
  id: string,
  payload: unknown,
): Promise<TResult | null> {
  const endpoint = await endpointResolver()
  if (!endpoint) {
    return null
  }

  const { result } = await invokeControlSurface(endpoint, { kind, id, payload })
  if (!result || result.ok === false) {
    return null
  }

  return result.value as TResult
}

async function invokePersistResult(
  endpointResolver: ControlSurfaceRemoteEndpointResolver,
  id: string,
  payload: unknown,
): Promise<PersistWriteResult> {
  const endpoint = await endpointResolver()
  if (!endpoint) {
    return resolveIoFailure(
      new Error('Remote worker endpoint unavailable.'),
      'notSubmitted',
      'endpoint-unavailable',
    )
  }
  const { result } = await invokeControlSurface(endpoint, { kind: 'command', id, payload })
  if (!result) {
    return resolveIoFailure(null)
  }

  if (result.ok === false) {
    return { ok: false, reason: 'io', error: withStage(result.error, 'worker-envelope') }
  }

  const value = result.value as PersistWriteResult
  return value.ok ? value : { ...value, error: withStage(value.error, 'worker-store') }
}

export function createRemotePersistenceStore(
  endpointResolver: ControlSurfaceRemoteEndpointResolver,
): PersistenceStore {
  const cache = new RevisionedSnapshotCache<RemotePersistedAppState>()
  function isRevisionConflictError(value: unknown): boolean {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return false
    }

    const record = value as { code?: unknown; debugMessage?: unknown }
    if (record.code !== 'persistence.invalid_state') {
      return false
    }

    return (
      typeof record.debugMessage === 'string' && record.debugMessage.includes('revision conflict')
    )
  }

  return {
    readWorkspaceStateRaw: async () => {
      try {
        return await invokeValue<string | null>(
          endpointResolver,
          'query',
          'sync.readWorkspaceStateRaw',
          null,
        )
      } catch {
        return null
      }
    },
    writeWorkspaceStateRaw: async raw => {
      const payload: WriteWorkspaceStateRawInput = { raw }
      let stage: PersistenceStage = 'endpoint-unavailable'
      try {
        const endpoint = await endpointResolver()
        if (!endpoint) {
          return resolveIoFailure(
            new Error('Remote worker endpoint unavailable.'),
            'notSubmitted',
            stage,
          )
        }
        stage = 'transport'
        const result = await submitPersistenceWrite(() =>
          invokePersistResult(async () => endpoint, 'sync.writeWorkspaceStateRaw', payload),
        )
        if (result.ok) {
          cache.invalidateLatest()
        }
        return classifyWriteResult(result)
      } catch (error) {
        const failure = persistenceWriteFailure(error, 'notSubmitted')
        return { ...failure, error: withStage(failure.error, stage) }
      }
    },
    readAppStateSnapshot: async () => {
      const result = requireRemoteAppStateSnapshot(
        await invokeRequiredValue<unknown>(endpointResolver, 'query', 'sync.state', null),
      )
      cache.set(result.revision, result.state)
      return { state: result.rawState, revision: result.revision }
    },
    readAppState: async () => {
      const result = requireRemoteAppStateSnapshot(
        await invokeRequiredValue<unknown>(endpointResolver, 'query', 'sync.state', null),
      )

      cache.set(result.revision, result.state)
      return result.rawState
    },
    readAppStateRevision: async () => {
      try {
        const result = requireRemoteAppStateSnapshot(
          await invokeRequiredValue<unknown>(endpointResolver, 'query', 'sync.state', null),
        )

        cache.set(result.revision, result.state)
        return result.revision
      } catch {
        return 0
      }
    },
    writeAppState: async (state, options) => {
      let stage: PersistenceStage = 'endpoint-unavailable'
      try {
        const endpoint = await endpointResolver()
        if (!endpoint) {
          return resolveIoFailure(
            new Error('Remote worker endpoint unavailable.'),
            'notSubmitted',
            stage,
          )
        }
        stage = 'transport'

        const readLatestSnapshot = async (): Promise<RemoteAppStateSnapshot> =>
          requireRemoteAppStateSnapshot(
            await invokeRequiredValueAtEndpoint<unknown>(endpoint, 'query', 'sync.state', null),
          )

        const attemptWrite = async (
          nextState: unknown,
          baseRevision: number | null,
        ): Promise<
          import('../../../../shared/sync/revisionedSnapshotCache').RevisionedWriteReceipt
        > => {
          const payload: WriteAppStateInput & { baseRevision?: number } = {
            state: nextState,
            ...(typeof baseRevision === 'number' ? { baseRevision } : {}),
            ...(options?.allowEmptyWorkspaceOverwrite === true
              ? { allowEmptyWorkspaceOverwrite: true }
              : {}),
          }
          const { result } = await invokeControlSurface(endpoint, {
            kind: 'command',
            id: 'sync.writeState',
            payload,
          })

          if (!result) {
            throw new Error('Remote control surface unavailable.')
          }

          if (result.ok === false) {
            // sync.writeState throws the store's I/O descriptor into the control envelope.
            throw withStage(
              result.error,
              result.error.code === 'persistence.io_failed' ? 'worker-store' : 'worker-envelope',
            )
          }

          return result.value as import('../../../../shared/sync/revisionedSnapshotCache').RevisionedWriteReceipt
        }

        const result = await writeRevisionedSnapshot({
          cache,
          baseRevision: options?.baseRevision,
          state,
          read: readLatestSnapshot,
          write: attemptWrite,
          normalize: normalizeAppState,
          merge: (latest, local, ancestor) =>
            mergePersistedAppStates(latest, local, ancestor, mergeAgentSettings),
          isConflict: isRevisionConflictError,
        })
        return {
          ok: true,
          level: 'full',
          bytes: Buffer.byteLength(JSON.stringify(result.state), 'utf8'),
          revision: result.revision,
          merged: result.merged,
          corrected: result.corrected,
          uncertain: result.uncertain,
        }
      } catch (error) {
        // Keep the Worker's own rejection (for example the empty-workspace overwrite guard).
        const failure = persistenceWriteFailure(error, 'notSubmitted')
        return { ...failure, error: withStage(failure.error, stage) }
      }
    },
    readNodeScrollback: async nodeId => {
      try {
        return await invokeValue<string | null>(
          endpointResolver,
          'query',
          'sync.readNodeScrollback',
          {
            nodeId,
          },
        )
      } catch {
        return null
      }
    },
    writeNodeScrollback: async (nodeId, scrollback) => {
      const payload: WriteNodeScrollbackInput = { nodeId, scrollback }
      try {
        return await invokePersistResult(endpointResolver, 'sync.writeNodeScrollback', payload)
      } catch (error) {
        return resolveIoFailure(error)
      }
    },
    readAgentNodePlaceholderScrollback: async nodeId => {
      const payload: ReadAgentNodePlaceholderScrollbackInput = { nodeId }
      try {
        return await invokeValue<string | null>(
          endpointResolver,
          'query',
          'sync.readAgentNodePlaceholderScrollback',
          payload,
        )
      } catch {
        return null
      }
    },
    writeAgentNodePlaceholderScrollback: async (nodeId, scrollback) => {
      const payload: WriteAgentNodePlaceholderScrollbackInput = { nodeId, scrollback }
      try {
        return await invokePersistResult(
          endpointResolver,
          'sync.writeAgentNodePlaceholderScrollback',
          payload,
        )
      } catch (error) {
        return resolveIoFailure(error)
      }
    },
    consumeRecovery: (): PersistenceRecoveryReason | null => null,
    dispose: () => {
      // noop
    },
  }
}
