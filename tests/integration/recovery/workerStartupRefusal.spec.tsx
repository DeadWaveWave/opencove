import { applyUiLanguage, getActiveUiLanguage, I18nProvider } from '../../../src/app/renderer/i18n'
import React from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useHydrateAppState } from '../../../src/app/renderer/shell/hooks/useHydrateAppState'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import { startWorkerHydration } from '../../../src/app/renderer/shell/hooks/workerSync/startupHydration'
import { AppShellBootBoundary } from '../../../src/app/renderer/shell/components/AppShellBootBoundary'
import { unsupportedWorkerError } from '../../../src/shared/compat/peerVersion'
import { createAppError } from '../../../src/shared/errors/appError'
import { reviveRendererAppError } from '../../../src/shared/errors/rendererAppError'
import { newerDocumentError } from '../../../src/shared/sync/newerDocument'
import { fixture } from '../../support/convergence/fixture'
import { newerDocument } from '../../support/newerDocumentFixture'
import { writePersistedState } from '../../../src/contexts/workspace/presentation/renderer/utils/persistence/write'
const original = useAppStore.getState(),
  originalApi = window.opencoveApi
function Harness() {
  const state = useAppStore()
  const { isPersistReady } = useHydrateAppState(state)
  return (
    <AppShellBootBoundary isBootReady={isPersistReady}>
      <div>Ready</div>
    </AppShellBootBoundary>
  )
}
afterEach(async () => {
  vi.restoreAllMocks()
  await applyUiLanguage('en')
  useAppStore.setState(original, true)
  window.opencoveApi = originalApi
})
it.each(['en', 'zh-CN'] as const)(
  'shows startup refusal and recovers after upgrade in %s, the language of the system',
  async language => {
    // The person's own setting is behind this Worker, which gives nothing.
    vi.spyOn(navigator, 'language', 'get').mockReturnValue(language)
    let upgraded = false
    const canonical = fixture(false)
    const write = vi.fn()
    window.opencoveApi = {
      persistence: {
        readAppState: async () => {
          if (!upgraded) {
            throw unsupportedWorkerError(null, '0.5.3')
          }
          return { state: { ...canonical, workspaces: [] }, revision: 1, recovery: null }
        },
        writeAppState: write,
      },
    } as unknown as typeof window.opencoveApi
    const view = render(<Harness />)
    try {
      await waitFor(() =>
        expect(screen.getByRole('alert').textContent).toContain(
          language === 'en'
            ? 'The Worker on this computer runs OpenCove 0.5.3.'
            : '这台电脑上的 Worker 运行的是 OpenCove 0.5.3。',
        ),
      )
      // Nothing is going on until the user has updated that Worker; then asking again is enough.
      expect(screen.getByRole('heading').textContent).toBe(
        language === 'en' ? 'OpenCove cannot use this Worker' : 'OpenCove 无法使用此 Worker',
      )
      expect(view.container.querySelector('.app-startup-state__progress')).toBeNull()
      expect(screen.getByRole('button')).toBeVisible()
      expect(useAppStore.getState().workerConnectionError).toMatchObject({
        details: { reason: 'worker_too_old' },
      })
      expect(useAppStore.getState().persistNotice).toMatchObject({
        kind: 'connection',
        tone: 'error',
      })
      expect(await writePersistedState(canonical)).toMatchObject({
        ok: false,
        outcome: 'notSubmitted',
      })
      expect(write).not.toHaveBeenCalled()
      upgraded = true
      await act(async () => {
        if (language === 'en') {
          window.dispatchEvent(new Event('online'))
        } else {
          fireEvent.click(screen.getByRole('button', { name: '重试连接' }))
        }
      })
      await waitFor(() => expect(screen.getByText('Ready')).toBeTruthy())
      expect(screen.queryByRole('alert')).toBeNull()
      expect(useAppStore.getState().workerConnectionError).toBeNull()
      expect(useAppStore.getState().persistNotice).toBeNull()
    } finally {
      view.unmount()
    }
  },
)

it('follows the setting again once a store without a document can be read', async () => {
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('zh-CN')
  let reachable = false
  window.opencoveApi = {
    persistence: {
      readAppState: async () => {
        if (!reachable) {
          throw createAppError('worker.unavailable')
        }
        return { state: null, revision: 0, recovery: null }
      },
      writeAppState: vi.fn(),
    },
  } as unknown as typeof window.opencoveApi
  const view = render(
    <I18nProvider>
      <Harness />
    </I18nProvider>,
  )
  try {
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Worker 不可用。'))
    // A screen reader picks its voice by it.
    expect(document.documentElement.lang).toBe('zh-CN')
    reachable = true
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    await waitFor(() => expect(screen.getByText('Ready')).toBeTruthy())
    const { language } = useAppStore.getState().agentSettings
    expect([getActiveUiLanguage(), document.documentElement.lang]).toEqual([language, language])
  } finally {
    view.unmount()
  }
})

it('stays in the language that the document named while its Worker is updated', async () => {
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
  const readAppState = vi.fn().mockRejectedValue(createAppError('worker.unavailable'))
  readAppState.mockRejectedValueOnce(newerDocumentError(newerDocument()))
  window.opencoveApi = {
    persistence: { readAppState, writeAppState: vi.fn() },
  } as unknown as typeof window.opencoveApi
  const view = render(<Harness />)
  try {
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('未知的窗口类型'))
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Worker 不可用。'))
  } finally {
    view.unmount()
  }
})

it.each([
  ['a document of a newer version', newerDocumentError(newerDocument())],
  ['the Worker on this computer when it is too old', unsupportedWorkerError(null, '0.5.3')],
  ['another Worker when it is too old', unsupportedWorkerError('10.0.0.2:4310', '0.5.3')],
])('asks %s again only when something changed', async (_name, refusal) => {
  vi.useFakeTimers()
  const hydrate = vi.fn(async () => {
    throw refusal
  })
  const stop = startWorkerHydration(hydrate, () => true)
  try {
    await vi.advanceTimersByTimeAsync(60_000)
    expect(hydrate).toHaveBeenCalledOnce()
    window.dispatchEvent(new Event('focus'))
    expect(hydrate).toHaveBeenCalledTimes(2)
  } finally {
    stop()
    vi.useRealTimers()
  }
})

it('keeps trying a Worker that does not answer, and shows that it does', async () => {
  window.opencoveApi = {
    persistence: {
      readAppState: async () => {
        throw createAppError('worker.unavailable')
      },
      writeAppState: vi.fn(),
    },
  } as unknown as typeof window.opencoveApi
  const view = render(<Harness />)
  try {
    await waitFor(() => expect(screen.getByRole('alert')).toBeVisible())
    expect(screen.getByRole('heading').textContent).toBe('Opening your workspace')
    expect(view.container.querySelector('.app-startup-state__progress')).not.toBeNull()
  } finally {
    view.unmount()
  }
})

it('says in the language of the document that a newer version saved it, and promises no retry', async () => {
  let updated = false
  const readAppState = vi.fn(async () => {
    if (!updated) {
      // As it arrives from Desktop main.
      throw reviveRendererAppError(newerDocumentError(newerDocument())!.toDescriptor())
    }
    return { state: { ...fixture(false), workspaces: [] }, revision: 2, recovery: null }
  })
  const write = vi.fn()
  window.opencoveApi = {
    persistence: { readAppState, writeAppState: write },
  } as unknown as typeof window.opencoveApi
  const view = render(
    <I18nProvider>
      <Harness />
    </I18nProvider>,
  )
  try {
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        '此工作区由更新版本的 OpenCove 保存（未知的窗口类型：whiteboard）。请更新 OpenCove 后再打开。没有更改任何内容。',
      ),
    )
    expect(screen.getByRole('heading').textContent).toBe('此工作区需要更新版本的 OpenCove')
    expect(screen.queryByRole('button')).toBeNull()
    expect(view.container.querySelector('.app-startup-state__progress')).toBeNull()
    expect(await writePersistedState(fixture(false))).toMatchObject({
      ok: false,
      outcome: 'notSubmitted',
      error: { code: 'persistence.saved_by_newer_version' },
    })
    expect(write).not.toHaveBeenCalled()
    expect(readAppState).toHaveBeenCalledOnce()

    updated = true
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    await waitFor(() => expect(screen.getByText('Ready')).toBeTruthy())
  } finally {
    view.unmount()
  }
})
