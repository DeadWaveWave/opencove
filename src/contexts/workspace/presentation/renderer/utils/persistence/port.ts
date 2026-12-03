import { persistenceWriteFailure, classifyWriteResult } from '@shared/sync/persistenceWriteOutcome'
import type { PersistWriteResult, ReadAppStateResult } from '@shared/contracts/dto'
import {
  createAppError,
  createAppErrorDescriptor,
  toAppErrorDescriptor,
} from '@shared/errors/appError'
import { LEGACY_STORAGE_KEY, STORAGE_KEY } from './constants'
import { getStorage, isQuotaExceededError } from './storage'

// Declared by no production API (#889): the preload adds it only to test runs.
interface TestRawStateWriteApi {
  writeWorkspaceStateRaw?: (payload: { raw: string }) => Promise<PersistWriteResult>
}

export type PersistencePortKind = 'ipc' | 'localStorage'

export interface PersistencePort {
  kind: PersistencePortKind
  readAppState: () => Promise<ReadAppStateResult | null>
  writeAppState: (
    state: unknown,
    options?: {
      requiresRefresh?: boolean
      baseRevision?: number | null
      allowEmptyWorkspaceOverwrite?: boolean
    },
  ) => Promise<PersistWriteResult>
  readNodeScrollback: (nodeId: string) => Promise<string | null>
  writeNodeScrollback: (nodeId: string, scrollback: string | null) => Promise<PersistWriteResult>
  readAgentNodePlaceholderScrollback: (nodeId: string) => Promise<string | null>
  writeAgentNodePlaceholderScrollback: (
    nodeId: string,
    scrollback: string | null,
  ) => Promise<PersistWriteResult>
  readWorkspaceStateRaw: () => Promise<string | null>
  writeWorkspaceStateRaw: (raw: string) => Promise<PersistWriteResult>
}

const NODE_SCROLLBACK_KEY_PREFIX = 'opencove:m0:node-scrollback:'
// @compat storage-cove-m0-keys
const LEGACY_NODE_SCROLLBACK_KEY_PREFIX = 'cove:m0:node-scrollback:'
const AGENT_PLACEHOLDER_SCROLLBACK_KEY_PREFIX = 'opencove:m0:agent-placeholder-scrollback:'
// @compat storage-cove-m0-keys
const LEGACY_AGENT_PLACEHOLDER_SCROLLBACK_KEY_PREFIX = 'cove:m0:agent-placeholder-scrollback:'
// @compat storage-cove-m0-keys
const LOCAL_SYNC_WRITE_EVENT_NAME = 'opencove.localSyncWrite'

export function publishLocalSyncWriteRevision(revision: unknown): void {
  if (typeof window === 'undefined') {
    return
  }

  if (typeof revision !== 'number' || !Number.isFinite(revision) || revision < 0) {
    return
  }

  try {
    window.dispatchEvent(
      new CustomEvent(LOCAL_SYNC_WRITE_EVENT_NAME, {
        detail: { revision: Math.floor(revision) },
      }),
    )
  } catch {
    // ignore event failures
  }
}

function createIpcPort(): PersistencePort | null {
  if (typeof window === 'undefined') {
    return null
  }

  const persistenceApi = window.opencoveApi?.persistence
  if (!persistenceApi) {
    return null
  }

  return {
    kind: 'ipc',
    readAppState: async () => {
      try {
        return await persistenceApi.readAppState()
      } catch (error) {
        throw createAppError(toAppErrorDescriptor(error, 'persistence.unavailable'))
      }
    },
    writeAppState: async (state, options) => {
      try {
        const result = await persistenceApi.writeAppState({
          state,
          baseRevision: options?.baseRevision,
          allowEmptyWorkspaceOverwrite: options?.allowEmptyWorkspaceOverwrite === true,
        })
        return classifyWriteResult(result)
      } catch (error) {
        return persistenceWriteFailure(error)
      }
    },
    readNodeScrollback: async nodeId => {
      try {
        return await persistenceApi.readNodeScrollback({ nodeId })
      } catch {
        return null
      }
    },
    writeNodeScrollback: async (nodeId, scrollback) => {
      try {
        return await persistenceApi.writeNodeScrollback({ nodeId, scrollback })
      } catch (error) {
        return {
          ok: false,
          reason: 'io',
          error: toAppErrorDescriptor(error, 'persistence.io_failed'),
        }
      }
    },
    readAgentNodePlaceholderScrollback: async nodeId => {
      try {
        return await persistenceApi.readAgentNodePlaceholderScrollback({ nodeId })
      } catch {
        return null
      }
    },
    writeAgentNodePlaceholderScrollback: async (nodeId, scrollback) => {
      try {
        return await persistenceApi.writeAgentNodePlaceholderScrollback({ nodeId, scrollback })
      } catch (error) {
        return {
          ok: false,
          reason: 'io',
          error: toAppErrorDescriptor(error, 'persistence.io_failed'),
        }
      }
    },
    readWorkspaceStateRaw: async () => {
      try {
        return await persistenceApi.readWorkspaceStateRaw()
      } catch {
        return null
      }
    },
    writeWorkspaceStateRaw: async raw => {
      try {
        // Only test runs expose the raw write (#889); elsewhere it is unavailable, not a crash.
        const writeRaw = (persistenceApi as TestRawStateWriteApi).writeWorkspaceStateRaw
        if (!writeRaw) {
          throw createAppError('persistence.unavailable')
        }
        return classifyWriteResult(await writeRaw({ raw }))
      } catch (error) {
        return persistenceWriteFailure(error)
      }
    },
  }
}

function createLocalStoragePort(): PersistencePort | null {
  const storage = getStorage()
  if (!storage) {
    return null
  }

  // @compat storage-cove-m0-keys
  const readWithLegacyFallback = (key: string, legacyKey: string): string | null =>
    storage.getItem(key) ?? storage.getItem(legacyKey)

  return {
    kind: 'localStorage',
    readAppState: async () => {
      // @compat storage-cove-m0-keys
      const raw = readWithLegacyFallback(STORAGE_KEY, LEGACY_STORAGE_KEY)
      if (!raw) {
        return { state: null, recovery: null, revision: null }
      }

      try {
        const parsed = JSON.parse(raw) as unknown
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return { state: null, recovery: null, revision: null }
        }

        return { state: parsed, recovery: null, revision: null }
      } catch {
        return { state: null, recovery: null, revision: null }
      }
    },
    writeAppState: async state => {
      const raw = JSON.stringify(state)

      try {
        storage.setItem(STORAGE_KEY, raw)
        // @compat storage-cove-m0-keys
        storage.removeItem(LEGACY_STORAGE_KEY)
        return { ok: true, level: 'full', bytes: raw.length }
      } catch (error) {
        return {
          ok: false,
          reason: isQuotaExceededError(error) ? 'quota' : 'unknown',
          error: createAppErrorDescriptor(
            isQuotaExceededError(error)
              ? 'persistence.quota_exceeded'
              : 'persistence.invalid_state',
          ),
        }
      }
    },
    readNodeScrollback: async nodeId =>
      // @compat storage-cove-m0-keys
      readWithLegacyFallback(
        `${NODE_SCROLLBACK_KEY_PREFIX}${nodeId}`,
        `${LEGACY_NODE_SCROLLBACK_KEY_PREFIX}${nodeId}`,
      ),
    writeNodeScrollback: async (nodeId, scrollback) => {
      const key = `${NODE_SCROLLBACK_KEY_PREFIX}${nodeId}`
      // @compat storage-cove-m0-keys
      const legacyKey = `${LEGACY_NODE_SCROLLBACK_KEY_PREFIX}${nodeId}`

      try {
        if (!scrollback || scrollback.length === 0) {
          storage.removeItem(key)
          // @compat storage-cove-m0-keys
          storage.removeItem(legacyKey)
          return { ok: true, level: 'full', bytes: 0 }
        }

        storage.setItem(key, scrollback)
        // @compat storage-cove-m0-keys
        storage.removeItem(legacyKey)
        return { ok: true, level: 'full', bytes: scrollback.length }
      } catch (error) {
        return {
          ok: false,
          reason: isQuotaExceededError(error) ? 'quota' : 'unknown',
          error: createAppErrorDescriptor(
            isQuotaExceededError(error)
              ? 'persistence.quota_exceeded'
              : 'persistence.invalid_state',
          ),
        }
      }
    },
    readAgentNodePlaceholderScrollback: async nodeId =>
      // @compat storage-cove-m0-keys
      readWithLegacyFallback(
        `${AGENT_PLACEHOLDER_SCROLLBACK_KEY_PREFIX}${nodeId}`,
        `${LEGACY_AGENT_PLACEHOLDER_SCROLLBACK_KEY_PREFIX}${nodeId}`,
      ),
    writeAgentNodePlaceholderScrollback: async (nodeId, scrollback) => {
      const key = `${AGENT_PLACEHOLDER_SCROLLBACK_KEY_PREFIX}${nodeId}`
      // @compat storage-cove-m0-keys
      const legacyKey = `${LEGACY_AGENT_PLACEHOLDER_SCROLLBACK_KEY_PREFIX}${nodeId}`

      try {
        if (!scrollback || scrollback.length === 0) {
          storage.removeItem(key)
          // @compat storage-cove-m0-keys
          storage.removeItem(legacyKey)
          return { ok: true, level: 'full', bytes: 0 }
        }

        storage.setItem(key, scrollback)
        // @compat storage-cove-m0-keys
        storage.removeItem(legacyKey)
        return { ok: true, level: 'full', bytes: scrollback.length }
      } catch (error) {
        return {
          ok: false,
          reason: isQuotaExceededError(error) ? 'quota' : 'unknown',
          error: createAppErrorDescriptor(
            isQuotaExceededError(error)
              ? 'persistence.quota_exceeded'
              : 'persistence.invalid_state',
          ),
        }
      }
    },
    // @compat storage-cove-m0-keys
    readWorkspaceStateRaw: async () => readWithLegacyFallback(STORAGE_KEY, LEGACY_STORAGE_KEY),
    writeWorkspaceStateRaw: async raw => {
      try {
        storage.setItem(STORAGE_KEY, raw)
        // @compat storage-cove-m0-keys
        storage.removeItem(LEGACY_STORAGE_KEY)
        return { ok: true, level: 'full', bytes: raw.length }
      } catch (error) {
        return {
          ok: false,
          reason: isQuotaExceededError(error) ? 'quota' : 'unknown',
          error: createAppErrorDescriptor(
            isQuotaExceededError(error)
              ? 'persistence.quota_exceeded'
              : 'persistence.invalid_state',
          ),
        }
      }
    },
  }
}

export function getPersistencePort(): PersistencePort | null {
  return createIpcPort() ?? createLocalStoragePort()
}

// @compat storage-cove-m0-keys
export function readLegacyLocalStorageRaw(): string | null {
  const storage = getStorage()
  if (!storage) {
    return null
  }

  return storage.getItem(STORAGE_KEY) ?? storage.getItem(LEGACY_STORAGE_KEY)
}
