import React from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { rendererDiagnosticsStore } from '../../../src/app/renderer/performanceDiagnostics/rendererDiagnosticsEngine'
import { usePerformanceDiagnosticsSnapshot } from '../../../src/app/renderer/performanceDiagnostics/rendererDiagnosticsSampling'
import { useRendererDiagnosticsEngine } from '../../../src/app/renderer/shell/hooks/useRendererDiagnosticsEngine'
import type { PerformanceDiagnosticsSnapshotResult } from '../../../src/shared/contracts/dto'
import { installDiagnosticsEnvironment } from './rendererDiagnosticsEngine.harness'

const snapshotFixture: PerformanceDiagnosticsSnapshotResult = {
  capturedAt: '2026-05-08T00:00:00.000Z',
  platform: 'win32',
  arch: 'x64',
  mainPid: 100,
  processTree: {
    status: 'available',
    rootPid: 100,
    sampledProcessCount: 1,
    message: null,
  },
  processes: [],
  processSummary: [
    {
      kind: 'opencove-renderer',
      scope: 'opencove',
      count: 1,
      workingSetBytes: 24 * 1024 * 1024,
      privateBytes: 20 * 1024 * 1024,
      threadCount: 12,
    },
  ],
  electronMetrics: [],
  notes: [],
}

function SnapshotHarness(): React.JSX.Element {
  const { snapshot, isLoading, error } = usePerformanceDiagnosticsSnapshot({
    enabled: true,
    pollIntervalMs: null,
  })

  return (
    <div>
      <span data-testid="snapshot-loading">{String(isLoading)}</span>
      <span data-testid="snapshot-error">{error ?? ''}</span>
      <span data-testid="snapshot-captured-at">{snapshot?.capturedAt ?? ''}</span>
    </div>
  )
}

function EngineHarness(): null {
  useRendererDiagnosticsEngine()
  return null
}

describe('performance diagnostics hooks in StrictMode', () => {
  afterEach(() => {
    delete (window as typeof window & { opencoveApi?: Window['opencoveApi'] }).opencoveApi
    vi.restoreAllMocks()
  })

  it('settles the diagnostics snapshot request in StrictMode', async () => {
    const getSnapshot = vi.fn(async () => snapshotFixture)

    ;(window as typeof window & { opencoveApi?: Window['opencoveApi'] }).opencoveApi = {
      performanceDiagnostics: {
        getSnapshot,
      },
    } as Window['opencoveApi']

    render(
      <React.StrictMode>
        <SnapshotHarness />
      </React.StrictMode>,
    )

    await waitFor(() =>
      expect(screen.getByTestId('snapshot-captured-at')).toHaveTextContent(
        snapshotFixture.capturedAt,
      ),
    )
    expect(screen.getByTestId('snapshot-loading')).toHaveTextContent('false')
    expect(screen.getByTestId('snapshot-error')).toBeEmptyDOMElement()
    expect(getSnapshot).toHaveBeenCalled()
  })

  it('records one incident and attaches its process snapshot once in StrictMode', async () => {
    const environment = installDiagnosticsEnvironment()
    try {
      const getSnapshot = vi.fn(async () => snapshotFixture)
      ;(window as typeof window & { opencoveApi?: Window['opencoveApi'] }).opencoveApi = {
        performanceDiagnostics: { getSnapshot },
        debug: { logTerminalDiagnostics: vi.fn(), logRuntimeDiagnostics: vi.fn() },
      } as Window['opencoveApi']

      const view = render(
        <React.StrictMode>
          <EngineHarness />
        </React.StrictMode>,
      )
      act(() => {
        environment.advance(2_000)
        environment.advance(140, 140)
        environment.advance(1_100)
      })
      await act(async () => {
        await Promise.resolve()
      })

      const { incidents } = rendererDiagnosticsStore.getState()
      expect(incidents[0]?.trigger).toBe('frameJank')
      expect(incidents[0]?.processSnapshot?.capturedAt).toBe(snapshotFixture.capturedAt)
      expect(incidents[0]?.processSnapshotError).toBeNull()
      expect(getSnapshot).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(1)
      view.unmount()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      environment.dispose()
    }
  })
})
