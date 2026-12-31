import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { applyUiLanguage } from '../../../src/app/renderer/i18n'
import { toShellWorkspaceState } from '../../../src/app/renderer/shell/hooks/useHydrateAppState.helpers'
import { useWorkerSyncStateUpdates } from '../../../src/app/renderer/shell/hooks/useWorkerSyncStateUpdates'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import {
  markPersistedStateAsSynced,
  writePersistedState,
} from '../../../src/contexts/workspace/presentation/renderer/utils/persistence/write'
import type { SyncEventPayload } from '../../../src/shared/contracts/dto'
import { reviveRendererAppError } from '../../../src/shared/errors/rendererAppError'
import { newerDocumentError } from '../../../src/shared/sync/newerDocument'
import { fixture } from '../../support/convergence/fixture'
import { newerDocument } from '../../support/newerDocumentFixture'

const originalState = useAppStore.getState(),
  originalApi = window.opencoveApi
afterEach(async () => {
  await applyUiLanguage('en')
  window.opencoveApi = originalApi
  useAppStore.setState(originalState, true)
})

it.each([
  ['en', 'Changes you make here are not saved.'],
  ['zh-CN', '你在这里所做的更改不会被保存。'],
] as const)(
  'says on an open canvas that nothing is saved while the document needs a newer version (%s)',
  async (language, notSaved) => {
    await applyUiLanguage(language)
    const durable = fixture(false)
    let revision = 1
    let newer = false
    let emit!: (event: SyncEventPayload) => void
    const read = vi.fn(async () => {
      if (newer) {
        throw reviveRendererAppError(newerDocumentError(newerDocument())!.toDescriptor())
      }
      return { state: structuredClone(durable), revision, recovery: null }
    })
    const write = vi.fn(async () => ({ ok: true, level: 'full', bytes: 1, revision: ++revision }))
    window.opencoveApi = {
      persistence: { readAppState: read, writeAppState: write },
      sync: {
        onStateUpdated: (listener: typeof emit) => {
          emit = listener
          return () => {}
        },
      },
    } as unknown as typeof window.opencoveApi
    useAppStore.setState({
      workspaces: durable.workspaces.map(workspace => toShellWorkspaceState(workspace)),
      activeWorkspaceId: durable.activeWorkspaceId,
      agentSettings: durable.settings,
    })
    markPersistedStateAsSynced(durable, revision)
    const view = renderHook(() => useWorkerSyncStateUpdates({ enabled: true }))
    const otherClientSaved = () =>
      act(async () => {
        emit({
          type: 'app_state.updated',
          operationId: 'sync.writeState',
          revision: ++revision,
        } as SyncEventPayload)
      })
    try {
      await waitFor(() => expect(read).toHaveBeenCalledOnce())

      newer = true
      await otherClientSaved()
      await waitFor(() => expect(useAppStore.getState().persistNotice).toBeTruthy())
      const { message } = useAppStore.getState().persistNotice!
      expect(message).toContain('whiteboard')
      expect(message).toContain(notSaved)
      const candidate = structuredClone(durable)
      candidate.workspaces[0].name = 'Renamed meanwhile'
      expect(await writePersistedState(candidate)).toMatchObject({
        ok: false,
        outcome: 'notSubmitted',
      })
      expect(write).not.toHaveBeenCalled()

      newer = false
      await otherClientSaved()
      await waitFor(() => expect(useAppStore.getState().persistNotice).toBeNull())
      expect(await writePersistedState(candidate)).toMatchObject({ ok: true })
    } finally {
      view.unmount()
    }
  },
)
