import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createBrowserPersistenceApi } from '@app/renderer/browser/browserOpenCoveApi.persistence'
import { invokeBrowserControlSurface } from '@app/renderer/browser/browserControlSurface'
import { createAppError } from '@shared/errors/appError'
import { newerDocument } from '../../support/newerDocumentFixture'

vi.mock('@app/renderer/browser/browserControlSurface', () => ({
  invokeBrowserControlSurface: vi.fn(),
}))
const invoke = vi.mocked(invokeBrowserControlSurface)
beforeEach(() => {
  invoke.mockReset()
})

describe('Web client on a document of a newer version', () => {
  it('refuses to read it with the typed reason instead of showing other windows', async () => {
    invoke.mockResolvedValueOnce({ revision: 2, state: newerDocument() })
    await expect(createBrowserPersistenceApi().readAppState()).rejects.toMatchObject({
      code: 'persistence.saved_by_newer_version',
      params: { part: 'windowType', name: 'whiteboard', language: 'zh-CN' },
    })
  })

  it('does not write over it when another client saved it after the last read', async () => {
    const known = { ...newerDocument(), workspaces: [] }
    invoke
      .mockResolvedValueOnce({ revision: 1, state: known })
      .mockRejectedValueOnce(
        createAppError('persistence.invalid_state', { details: { reason: 'revisionConflict' } }),
      )
      .mockResolvedValueOnce({ revision: 2, state: newerDocument() })
    const api = createBrowserPersistenceApi()
    await api.readAppState()

    expect(await api.writeAppState({ state: known, baseRevision: 1 })).toMatchObject({
      ok: false,
      outcome: 'notSubmitted',
      error: { code: 'persistence.saved_by_newer_version', params: { name: 'whiteboard' } },
    })
    expect(invoke.mock.calls.filter(([call]) => call.id === 'sync.writeState')).toHaveLength(1)
  })
})
