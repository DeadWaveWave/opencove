import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAppError } from '@shared/errors/appError'
import { applyUiLanguage } from '@app/renderer/i18n'
import { WorkerSection } from '../../../src/contexts/settings/presentation/renderer/settingsPanel/WorkerSection'
import { en } from '../../../src/app/renderer/i18n/locales/en'
import { zhCN } from '../../../src/app/renderer/i18n/locales/zh-CN'

function installWorkerApi(
  mode: 'standalone' | 'local' | 'remote',
  options?: { isPackaged?: boolean },
) {
  const workerStart = vi.fn()

  Object.defineProperty(window, 'opencoveApi', {
    configurable: true,
    value: {
      meta: {
        isPackaged: options?.isPackaged ?? false,
      },
      workerClient: {
        getConfig: vi.fn().mockResolvedValue({
          version: 1,
          mode,
          remote: null,
          webUi: {
            enabled: false,
            port: null,
            exposeOnLan: false,
            passwordSet: false,
          },
          updatedAt: null,
        }),
        setConfig: vi.fn(),
        relaunch: vi.fn(),
      },
      worker: {
        getStatus: vi.fn().mockResolvedValue({ status: 'stopped', connection: null }),
        start: workerStart,
        stop: vi.fn(),
        getWebUiUrl: vi.fn(),
      },
      cli: {
        getStatus: vi.fn().mockResolvedValue({ installed: false, path: null, healthy: false }),
        install: vi.fn(),
        uninstall: vi.fn(),
      },
      clipboard: {
        writeText: vi.fn(),
      },
    },
  })

  return { workerStart }
}

describe('WorkerSection', () => {
  afterEach(async () => {
    await applyUiLanguage('en')
    delete (window as { opencoveApi?: unknown }).opencoveApi
    vi.restoreAllMocks()
  })

  it.each([
    ['en', 'worker.stop_not_owned', en.common.workerStopNotOwned],
    ['zh-CN', 'worker.stop_not_owned', zhCN.common.workerStopNotOwned],
    ['en', 'worker.external_owner_unreachable', en.common.workerExternalOwnerUnreachable],
    ['zh-CN', 'worker.external_owner_unreachable', zhCN.common.workerExternalOwnerUnreachable],
  ] as const)('shows %s text for %s', async (language, code, message) => {
    await applyUiLanguage(language)
    installWorkerApi('local')
    vi.mocked(window.opencoveApi.worker.getStatus).mockResolvedValue({
      status: 'running',
      connection: {
        version: 1,
        pid: 12345,
        hostname: '127.0.0.1',
        port: 4321,
        token: 'test',
        createdAt: 'test',
        appVersion: 'test',
        startedBy: 'cli',
      },
    })
    vi.mocked(window.opencoveApi.worker.stop).mockRejectedValue(
      language === 'en' ? createAppError(code) : { code },
    )
    render(<WorkerSection />)
    const button = await screen.findByTestId('settings-worker-local-stop')
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    expect(await screen.findByText(message)).toBeVisible()
    expect(window.opencoveApi.worker.stop).toHaveBeenCalledTimes(1)
  })

  const cliConnection = {
    version: 1,
    pid: 12345,
    hostname: '127.0.0.1',
    port: 4321,
    token: 'test',
    createdAt: 'test',
    appVersion: '1.0.0',
    startedBy: 'cli' as const,
  }

  it.each([
    ['en', en.settingsPanel.worker.local.versionSkew],
    ['zh-CN', zhCN.settingsPanel.worker.local.versionSkew],
  ] as const)('shows the %s version skew notice with both versions', async (language, template) => {
    await applyUiLanguage(language)
    installWorkerApi('local')
    vi.mocked(window.opencoveApi.worker.getStatus).mockResolvedValue({
      status: 'running',
      connection: cliConnection,
      versionSkew: { workerAppVersion: '1.0.0', desktopAppVersion: '1.1.0' },
    })

    render(<WorkerSection />)

    const notice = await screen.findByTestId('settings-worker-local-version-skew')
    const text = template
      .replaceAll('{{workerVersion}}', '1.0.0')
      .replaceAll('{{desktopVersion}}', '1.1.0')
    expect(notice).toHaveTextContent(text)
    expect(text).toContain('1.0.0')
    expect(text).toContain('1.1.0')
  })

  it('shows the literal zh-CN notice text', async () => {
    await applyUiLanguage('zh-CN')
    installWorkerApi('local')
    vi.mocked(window.opencoveApi.worker.getStatus).mockResolvedValue({
      status: 'running',
      connection: cliConnection,
      versionSkew: { workerAppVersion: '1.0.0', desktopAppVersion: '1.1.0' },
    })

    render(<WorkerSection />)

    expect(await screen.findByTestId('settings-worker-local-version-skew')).toHaveTextContent(
      '由 CLI 启动 · Worker 1.0.0 · 当前应用 1.1.0。请在运行它的终端重启该 Worker，以使用 1.1.0。',
    )
  })

  it('names an unknown Worker version in the notice', async () => {
    installWorkerApi('local')
    vi.mocked(window.opencoveApi.worker.getStatus).mockResolvedValue({
      status: 'running',
      connection: { ...cliConnection, appVersion: null },
      versionSkew: { workerAppVersion: null, desktopAppVersion: '1.1.0' },
    })

    render(<WorkerSection />)

    expect(await screen.findByTestId('settings-worker-local-version-skew')).toHaveTextContent(
      'Worker unknown',
    )
  })

  it('shows no notice without skew', async () => {
    installWorkerApi('local')
    vi.mocked(window.opencoveApi.worker.getStatus).mockResolvedValue({
      status: 'running',
      connection: cliConnection,
    })

    render(<WorkerSection />)

    await screen.findByTestId('settings-worker-local-token')
    expect(screen.queryByTestId('settings-worker-local-version-skew')).not.toBeInTheDocument()
  })

  it('explains unavailable local control without changing the session configuration', async () => {
    const { workerStart } = installWorkerApi('standalone')

    render(<WorkerSection />)

    const startButton = await screen.findByTestId('settings-worker-local-start')
    await waitFor(() => expect(startButton).toBeEnabled())

    fireEvent.click(startButton)

    expect(workerStart).not.toHaveBeenCalled()
    await waitFor(() => {
      expect(screen.getByText('This session is not using a local Worker.')).toBeVisible()
    })
  })

  it.each([false, true])(
    'hides mode controls without mutating runtime in packaged=%s',
    async isPackaged => {
      installWorkerApi('local', { isPackaged })

      render(<WorkerSection />)

      await waitFor(() => expect(screen.getByTestId('settings-worker-local-start')).toBeEnabled())
      expect(screen.queryByText('Current Mode')).not.toBeInTheDocument()
      expect(screen.queryByText('Worker Mode')).not.toBeInTheDocument()
      expect(screen.queryByTestId('settings-worker-home-mode-value')).not.toBeInTheDocument()
      expect(screen.queryByTestId('settings-worker-home-mode-trigger')).not.toBeInTheDocument()
      expect(screen.queryByTestId('settings-worker-apply-restart')).not.toBeInTheDocument()
      expect(screen.queryByTestId('settings-worker-remote-hostname')).not.toBeInTheDocument()
      expect(window.opencoveApi.workerClient.setConfig).not.toHaveBeenCalled()
      expect(window.opencoveApi.workerClient.relaunch).not.toHaveBeenCalled()
      expect(window.opencoveApi.worker.start).not.toHaveBeenCalled()
      expect(window.opencoveApi.worker.stop).not.toHaveBeenCalled()
    },
  )
})
