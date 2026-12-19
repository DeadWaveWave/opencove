import { ipcMain } from 'electron'
import { persistWriteWireResult } from '../appStateWriteResult'
import { IPC_CHANNELS } from '../../../../shared/contracts/ipc'
import type { PersistWriteResult, ReadAppStateResult } from '../../../../shared/contracts/dto'
import type { IpcRegistrationDisposable } from '../../../../app/main/ipc/types'
import { registerHandledIpc } from '../../../../shared/mainIpc/registerHandledIpc'
import type { PersistenceStore } from '../PersistenceStore'
import {
  approveRawStateRoots,
  assertApproveStateRoots,
  type ApproveStateRoots,
} from '../stateRootApproval'
import {
  PayloadTooLargeError,
  normalizeReadAgentNodePlaceholderScrollbackPayload,
  normalizeReadNodeScrollbackPayload,
  normalizeWriteAppStatePayload,
  normalizeWriteAgentNodePlaceholderScrollbackPayload,
  normalizeWriteNodeScrollbackPayload,
  normalizeWriteWorkspaceStateRawPayload,
} from './validate'
import { createAppErrorDescriptor, toAppErrorDescriptor } from '../../../../shared/errors/appError'
import { isTestGateEnabled } from '../../../../shared/runtime/testGate'

async function delay(ms: number): Promise<void> {
  if (!Number.isFinite(ms) || ms <= 0) {
    return
  }

  await new Promise(resolve => {
    setTimeout(resolve, ms)
  })
}

export function registerPersistenceIpcHandlers(
  getStore: () => Promise<PersistenceStore>,
  options: {
    /** Approves the workspace roots of a written state before the write reaches the store (#427). */
    approveStateRoots: ApproveStateRoots
    maxRawBytes?: number
  },
): IpcRegistrationDisposable {
  assertApproveStateRoots(options?.approveStateRoots, 'registerPersistenceIpcHandlers')
  const { approveStateRoots } = options
  registerHandledIpc(
    IPC_CHANNELS.persistenceReadWorkspaceStateRaw,
    async (): Promise<string | null> => {
      try {
        const store = await getStore()
        return await store.readWorkspaceStateRaw()
      } catch {
        return null
      }
    },
    { defaultErrorCode: 'persistence.io_failed' },
  )

  // Test-only: this write approves the roots it carries, so a production renderer gets no handler.
  if (isTestGateEnabled()) {
    registerHandledIpc(
      IPC_CHANNELS.persistenceWriteWorkspaceStateRaw,
      async (_event, payload: unknown): Promise<PersistWriteResult> => {
        let normalized: { raw: string }

        try {
          normalized = normalizeWriteWorkspaceStateRawPayload(payload, options)
        } catch (error) {
          return {
            ok: false,
            reason: error instanceof PayloadTooLargeError ? 'payload_too_large' : 'unknown',
            error:
              error instanceof PayloadTooLargeError
                ? createAppErrorDescriptor('persistence.payload_too_large', {
                    params: {
                      bytes: error.bytes,
                      maxBytes: error.maxBytes,
                    },
                    debugMessage: error.message,
                  })
                : createAppErrorDescriptor('persistence.invalid_state', {
                    debugMessage: toAppErrorDescriptor(error).debugMessage,
                  }),
          }
        }

        try {
          const store = await getStore()
          await approveRawStateRoots(approveStateRoots, normalized.raw)
          return persistWriteWireResult(await store.writeWorkspaceStateRaw(normalized.raw))
        } catch (error) {
          return {
            ok: false,
            reason: 'io',
            error: toAppErrorDescriptor(error, 'persistence.io_failed'),
          }
        }
      },
      { defaultErrorCode: 'persistence.io_failed' },
    )
  }

  registerHandledIpc(
    IPC_CHANNELS.persistenceReadAppState,
    async (): Promise<ReadAppStateResult> => {
      const store = await getStore()
      const snapshot = store.readAppStateSnapshot
        ? await store.readAppStateSnapshot()
        : { state: await store.readAppState(), revision: null }
      const { state, revision } = snapshot
      const recovery = store.consumeRecovery()
      return { state, recovery, revision }
    },
    { defaultErrorCode: 'persistence.unavailable' },
  )

  registerHandledIpc(
    IPC_CHANNELS.persistenceWriteAppState,
    async (_event, payload: unknown): Promise<PersistWriteResult> => {
      let normalized: {
        baseRevision?: number | null
        state: unknown
        allowEmptyWorkspaceOverwrite?: boolean | null
      }

      try {
        normalized = normalizeWriteAppStatePayload(payload)
      } catch (error) {
        return {
          ok: false,
          reason: 'unknown',
          error: createAppErrorDescriptor('persistence.invalid_state', {
            debugMessage: toAppErrorDescriptor(error).debugMessage,
          }),
        }
      }

      try {
        const delayMsRaw = process.env['OPENCOVE_TEST_PERSIST_APP_STATE_WRITE_DELAY_MS']
        const delayMs =
          process.env.NODE_ENV === 'test' && delayMsRaw ? Number.parseInt(delayMsRaw, 10) : 0
        if (delayMs > 0) {
          await delay(delayMs)
        }

        const store = await getStore()
        return persistWriteWireResult(
          await store.writeAppState(normalized.state, {
            baseRevision: normalized.baseRevision,
            allowEmptyWorkspaceOverwrite: normalized.allowEmptyWorkspaceOverwrite === true,
          }),
        )
      } catch (error) {
        return {
          ok: false,
          reason: 'io',
          error: toAppErrorDescriptor(error, 'persistence.io_failed'),
        }
      }
    },
    { defaultErrorCode: 'persistence.io_failed' },
  )

  registerHandledIpc(
    IPC_CHANNELS.persistenceReadNodeScrollback,
    async (_event, payload: unknown): Promise<string | null> => {
      let normalized: { nodeId: string }

      try {
        normalized = normalizeReadNodeScrollbackPayload(payload)
      } catch {
        return null
      }

      try {
        const store = await getStore()
        return await store.readNodeScrollback(normalized.nodeId)
      } catch {
        return null
      }
    },
    { defaultErrorCode: 'persistence.io_failed' },
  )

  registerHandledIpc(
    IPC_CHANNELS.persistenceWriteNodeScrollback,
    async (_event, payload: unknown): Promise<PersistWriteResult> => {
      let normalized: { nodeId: string; scrollback: string | null }

      try {
        normalized = normalizeWriteNodeScrollbackPayload(payload)
      } catch (error) {
        return {
          ok: false,
          reason: 'unknown',
          error: createAppErrorDescriptor('persistence.invalid_node_id', {
            debugMessage: toAppErrorDescriptor(error).debugMessage,
          }),
        }
      }

      try {
        const store = await getStore()
        return await store.writeNodeScrollback(normalized.nodeId, normalized.scrollback)
      } catch (error) {
        return {
          ok: false,
          reason: 'io',
          error: toAppErrorDescriptor(error, 'persistence.io_failed'),
        }
      }
    },
    { defaultErrorCode: 'persistence.io_failed' },
  )

  registerHandledIpc(
    IPC_CHANNELS.persistenceReadAgentNodePlaceholderScrollback,
    async (_event, payload: unknown): Promise<string | null> => {
      let normalized: { nodeId: string }

      try {
        normalized = normalizeReadAgentNodePlaceholderScrollbackPayload(payload)
      } catch {
        return null
      }

      try {
        const store = await getStore()
        return await store.readAgentNodePlaceholderScrollback(normalized.nodeId)
      } catch {
        return null
      }
    },
    { defaultErrorCode: 'persistence.io_failed' },
  )

  registerHandledIpc(
    IPC_CHANNELS.persistenceWriteAgentNodePlaceholderScrollback,
    async (_event, payload: unknown): Promise<PersistWriteResult> => {
      let normalized: { nodeId: string; scrollback: string | null }

      try {
        normalized = normalizeWriteAgentNodePlaceholderScrollbackPayload(payload)
      } catch (error) {
        return {
          ok: false,
          reason: 'unknown',
          error: createAppErrorDescriptor('persistence.invalid_node_id', {
            debugMessage: toAppErrorDescriptor(error).debugMessage,
          }),
        }
      }

      try {
        const store = await getStore()
        return await store.writeAgentNodePlaceholderScrollback(
          normalized.nodeId,
          normalized.scrollback,
        )
      } catch (error) {
        return {
          ok: false,
          reason: 'io',
          error: toAppErrorDescriptor(error, 'persistence.io_failed'),
        }
      }
    },
    { defaultErrorCode: 'persistence.io_failed' },
  )

  return {
    dispose: () => {
      ipcMain.removeHandler(IPC_CHANNELS.persistenceReadWorkspaceStateRaw)
      ipcMain.removeHandler(IPC_CHANNELS.persistenceWriteWorkspaceStateRaw)
      ipcMain.removeHandler(IPC_CHANNELS.persistenceReadAppState)
      ipcMain.removeHandler(IPC_CHANNELS.persistenceWriteAppState)
      ipcMain.removeHandler(IPC_CHANNELS.persistenceReadNodeScrollback)
      ipcMain.removeHandler(IPC_CHANNELS.persistenceWriteNodeScrollback)
      ipcMain.removeHandler(IPC_CHANNELS.persistenceReadAgentNodePlaceholderScrollback)
      ipcMain.removeHandler(IPC_CHANNELS.persistenceWriteAgentNodePlaceholderScrollback)
    },
  }
}
