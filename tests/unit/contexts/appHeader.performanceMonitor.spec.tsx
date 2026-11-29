import React from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PerformanceIncident } from '../../../src/app/renderer/performanceDiagnostics/performanceIncidentRecorder'
import type { WritableRendererDiagnosticsStore } from '../../../src/app/renderer/performanceDiagnostics/rendererDiagnosticsStore'
import { AppHeader } from '../../../src/app/renderer/shell/components/AppHeader'

const seeded = vi.hoisted(() => ({ writable: null as WritableRendererDiagnosticsStore | null }))

// The header and panel read the app's read-only store; the test holds a writable twin of it.
vi.mock(
  '../../../src/app/renderer/performanceDiagnostics/rendererDiagnosticsEngine',
  async importOriginal => {
    const actual =
      await importOriginal<
        typeof import('../../../src/app/renderer/performanceDiagnostics/rendererDiagnosticsEngine')
      >()
    const store =
      await import('../../../src/app/renderer/performanceDiagnostics/rendererDiagnosticsStore')
    seeded.writable = store.createRendererDiagnosticsStore()
    return { ...actual, rendererDiagnosticsStore: store.toReadonlyStore(seeded.writable) }
  },
)

const rendererSnapshot = {
  domNodeCount: 120,
  terminalNodeCount: 10,
  xtermInstanceCount: 10,
  terminalCanvasCount: 10,
  jsHeapUsedBytes: 128 * 1024 * 1024,
  jsHeapTotalBytes: 256 * 1024 * 1024,
}

const frameSnapshot = {
  sampleCount: 120,
  frameP95Ms: 21,
  frameMaxMs: 45,
  longTaskCount: 2,
  longTaskTotalMs: 180,
}

const memoryTrend = {
  sampleCount: 30,
  durationMs: 30_000,
  baselineJsHeapUsedBytes: 96 * 1024 * 1024,
  currentJsHeapUsedBytes: 128 * 1024 * 1024,
  deltaJsHeapUsedBytes: 32 * 1024 * 1024,
  deltaPercent: 0.33,
  isGrowing: false,
}

const incident: PerformanceIncident = {
  id: 'incident-1',
  capturedAt: '2026-05-08T00:00:01.000Z',
  trigger: 'frameJank',
  status: 'janky',
  frameP95Ms: 48,
  frameMaxMs: 130,
  longTaskCount: 1,
  longTaskTotalMs: 80,
  longTaskDeltaCount: 1,
  longTaskDeltaMs: 80,
  jsHeapUsedBytes: 128 * 1024 * 1024,
  jsHeapDeltaBytes: 32 * 1024 * 1024,
  domNodeCount: 120,
  terminalNodeCount: 10,
  xtermInstanceCount: 10,
  processSnapshot: null,
  processSnapshotError: null,
}

beforeEach(() => {
  seeded.writable!.setState({
    dom: rendererSnapshot,
    frames: frameSnapshot,
    memoryTrend,
    status: 'busy',
    incidents: [],
  })
})

function renderHeader(overrides: Partial<React.ComponentProps<typeof AppHeader>> = {}) {
  return render(
    <AppHeader
      activeWorkspaceName="Workspace"
      activeWorkspacePath="/tmp/workspace"
      isControlCenterOpen={false}
      isCommandCenterOpen={false}
      isPerformanceMonitorEnabled={true}
      isPerformanceMonitorOpen={false}
      isIssueReportOpen={false}
      commandCenterShortcutHint="—"
      updateState={null}
      onToggleControlCenter={() => undefined}
      onToggleCommandCenter={() => undefined}
      onTogglePerformanceMonitor={() => undefined}
      onClosePerformanceMonitor={() => undefined}
      onToggleIssueReport={() => undefined}
      onCloseIssueReport={() => undefined}
      onOpenSettings={() => undefined}
      onCheckForUpdates={() => undefined}
      onDownloadUpdate={() => undefined}
      onInstallUpdate={() => undefined}
      {...overrides}
    />,
  )
}

describe('AppHeader performance monitor', () => {
  afterEach(() => {
    delete (window as typeof window & { opencoveApi?: Window['opencoveApi'] }).opencoveApi
  })

  it('toggles the performance monitor from the header status button', () => {
    const onTogglePerformanceMonitor = vi.fn()
    renderHeader({ onTogglePerformanceMonitor })

    fireEvent.click(screen.getByTestId('app-header-performance-monitor'))

    expect(onTogglePerformanceMonitor).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('app-header-performance-monitor')).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('colours the header status button from the shared store status', () => {
    renderHeader()
    const button = screen.getByTestId('app-header-performance-monitor')
    expect(button).toHaveClass('app-header__performance-button--busy')

    act(() => {
      seeded.writable!.setState({ status: 'janky' })
    })

    expect(button).toHaveClass('app-header__performance-button--janky')
    expect(button).not.toHaveClass('app-header__performance-button--busy')
  })

  it('hides the header performance button when the setting is off', () => {
    renderHeader({ isPerformanceMonitorEnabled: false, isPerformanceMonitorOpen: true })

    expect(screen.queryByTestId('app-header-performance-monitor')).not.toBeInTheDocument()
    expect(screen.queryByTestId('performance-monitor-panel')).not.toBeInTheDocument()
  })

  it('loads and copies the live performance report while open', async () => {
    const getSnapshot = vi.fn(async () => ({
      capturedAt: '2026-05-08T00:00:00.000Z',
      platform: 'win32',
      arch: 'x64',
      mainPid: 100,
      processTree: {
        status: 'available' as const,
        rootPid: 100,
        sampledProcessCount: 1,
        message: null,
      },
      processes: [],
      processSummary: [
        {
          kind: 'external-agent-codex' as const,
          scope: 'external-agent' as const,
          count: 10,
          workingSetBytes: 512 * 1024 * 1024,
          privateBytes: 640 * 1024 * 1024,
          threadCount: 42,
        },
      ],
      electronMetrics: [
        {
          pid: 100,
          type: 'Renderer',
          name: null,
          serviceName: null,
          cpuPercent: 8.5,
          memory: {
            workingSetSize: 256 * 1024,
            peakWorkingSetSize: 300 * 1024,
            privateBytes: 220 * 1024,
          },
        },
      ],
      notes: [],
    }))
    const writeText = vi.fn(async () => undefined)

    ;(window as typeof window & { opencoveApi?: Window['opencoveApi'] }).opencoveApi = {
      performanceDiagnostics: {
        getSnapshot,
      },
      clipboard: {
        readText: vi.fn(async () => ''),
        writeText,
      },
    } as Window['opencoveApi']

    renderHeader({ isPerformanceMonitorOpen: true })

    expect(await screen.findByTestId('performance-monitor-panel')).toBeVisible()
    expect(screen.getByText('No jank records yet.')).toBeVisible()
    await waitFor(() => expect(getSnapshot).toHaveBeenCalledTimes(1))
    expect(screen.getByText('Codex CLI')).toBeVisible()
    expect(screen.getAllByText('Threads')).toHaveLength(2)
    expect(screen.queryByText('Reserved memory')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTestId('performance-monitor-copy'))

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    expect(writeText.mock.calls[0]?.[0]).toContain('external-agent-codex')
    const report = JSON.parse(writeText.mock.calls[0]?.[0] as string)
    expect(report.renderer).toEqual({
      dom: rendererSnapshot,
      frames: frameSnapshot,
      memoryTrend,
      status: 'busy',
    })
    expect(report.incidents).toEqual([])
  })

  it('copies the recorded incidents in the report', async () => {
    const writeText = vi.fn(async () => undefined)
    ;(window as typeof window & { opencoveApi?: Window['opencoveApi'] }).opencoveApi = {
      performanceDiagnostics: { getSnapshot: vi.fn(async () => new Promise(() => undefined)) },
      clipboard: { readText: vi.fn(async () => ''), writeText },
    } as unknown as Window['opencoveApi']
    seeded.writable!.setState({ incidents: [incident] })
    renderHeader({ isPerformanceMonitorOpen: true })

    fireEvent.click(await screen.findByTestId('performance-monitor-copy'))

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    expect(JSON.parse(writeText.mock.calls[0]?.[0] as string).incidents).toEqual([incident])
  })

  it('shows the renderer samples from the store and follows them while open', async () => {
    ;(window as typeof window & { opencoveApi?: Window['opencoveApi'] }).opencoveApi = {
      performanceDiagnostics: { getSnapshot: vi.fn(async () => new Promise(() => undefined)) },
    } as unknown as Window['opencoveApi']
    renderHeader({ isPerformanceMonitorOpen: true })

    expect(await screen.findByText('21.0 ms')).toBeVisible()
    expect(screen.getByText('120')).toBeVisible()

    act(() => {
      seeded.writable!.setState({ frames: { ...frameSnapshot, frameP95Ms: 33.5 } })
    })

    expect(screen.getByText('33.5 ms')).toBeVisible()
  })

  it('shows automatically recorded jank incidents in the live panel', async () => {
    ;(window as typeof window & { opencoveApi?: Window['opencoveApi'] }).opencoveApi = {
      performanceDiagnostics: {
        getSnapshot: vi.fn(async () => ({
          capturedAt: '2026-05-08T00:00:00.000Z',
          platform: 'win32',
          arch: 'x64',
          mainPid: 100,
          processTree: {
            status: 'available' as const,
            rootPid: 100,
            sampledProcessCount: 0,
            message: null,
          },
          processes: [],
          processSummary: [],
          electronMetrics: [],
          notes: [],
        })),
      },
      clipboard: {
        readText: vi.fn(async () => ''),
        writeText: vi.fn(async () => undefined),
      },
    } as Window['opencoveApi']

    seeded.writable!.setState({ incidents: [incident] })
    renderHeader({ isPerformanceMonitorOpen: true })

    expect(await screen.findByText('Frame jank')).toBeVisible()
    expect(screen.getByText('48.0 ms')).toBeVisible()
  })
})
