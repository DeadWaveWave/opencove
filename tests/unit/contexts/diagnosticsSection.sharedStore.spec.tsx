import React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WritableRendererDiagnosticsStore } from '../../../src/app/renderer/performanceDiagnostics/rendererDiagnosticsStore'
import { DiagnosticsSection } from '../../../src/contexts/settings/presentation/renderer/settingsPanel/DiagnosticsSection'

const seeded = vi.hoisted(() => ({
  writable: null as WritableRendererDiagnosticsStore | null,
  live: { count: 0, totalMs: 0 },
}))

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
    return {
      ...actual,
      rendererDiagnosticsStore: store.toReadonlyStore(seeded.writable),
      rendererDiagnosticsEngine: {
        ...actual.rendererDiagnosticsEngine,
        getLiveLongTasks: () => seeded.live,
      },
    }
  },
)

function tile(label: string): HTMLElement {
  return screen.getByText(label).parentElement as HTMLElement
}

afterEach(() => {
  delete (window as typeof window & { opencoveApi?: Window['opencoveApi'] }).opencoveApi
})

describe('DiagnosticsSection on the shared diagnostics store', () => {
  it('shows long tasks counted after it mounted, not the ones counted before', () => {
    ;(window as typeof window & { opencoveApi?: Window['opencoveApi'] }).opencoveApi = {
      performanceDiagnostics: { getSnapshot: vi.fn(async () => new Promise(() => undefined)) },
      clipboard: { readText: vi.fn(async () => ''), writeText: vi.fn(async () => undefined) },
    } as unknown as Window['opencoveApi']
    const store = seeded.writable!
    seeded.live = { count: 5, totalMs: 400 }
    store.setState({
      frames: {
        sampleCount: 120,
        frameP95Ms: 17.5,
        frameMaxMs: 30,
        longTaskCount: 5,
        longTaskTotalMs: 400,
      },
      dom: {
        domNodeCount: 777,
        terminalNodeCount: 3,
        xtermInstanceCount: 2,
        terminalCanvasCount: 2,
        jsHeapUsedBytes: 128 * 1024 * 1024,
        jsHeapTotalBytes: 256 * 1024 * 1024,
      },
    })

    render(
      <DiagnosticsSection
        headerButtonEnabled={false}
        onChangeHeaderButtonEnabled={vi.fn()}
        onReportIssue={vi.fn()}
      />,
    )

    expect(within(tile('Long tasks')).getByText('0')).toBeVisible()
    expect(within(tile('Frame p95')).getByText('17.5 ms')).toBeVisible()
    expect(within(tile('DOM nodes')).getByText('777')).toBeVisible()

    act(() => {
      store.setState(state => ({
        frames: {
          ...state.frames,
          longTaskCount: 7,
          longTaskTotalMs: 520,
        },
      }))
    })

    expect(within(tile('Long tasks')).getByText('2')).toBeVisible()
  })

  it('shows 0 for a long task that happened after the last publish but before it mounted', () => {
    ;(window as typeof window & { opencoveApi?: Window['opencoveApi'] }).opencoveApi = {
      performanceDiagnostics: { getSnapshot: vi.fn(async () => new Promise(() => undefined)) },
      clipboard: { readText: vi.fn(async () => ''), writeText: vi.fn(async () => undefined) },
    } as unknown as Window['opencoveApi']
    const store = seeded.writable!
    const frames = {
      sampleCount: 120,
      frameP95Ms: 17.5,
      frameMaxMs: 30,
      longTaskCount: 5,
      longTaskTotalMs: 400,
    }
    store.setState({ frames })
    // The observer already counted a sixth task; the store gets it at its next publish.
    seeded.live = { count: 6, totalMs: 520 }

    render(
      <DiagnosticsSection
        headerButtonEnabled={false}
        onChangeHeaderButtonEnabled={vi.fn()}
        onReportIssue={vi.fn()}
      />,
    )
    expect(within(tile('Long tasks')).getByText('0')).toBeVisible()

    act(() => {
      store.setState({ frames: { ...frames, longTaskCount: 6, longTaskTotalMs: 520 } })
    })
    expect(within(tile('Long tasks')).getByText('0')).toBeVisible()

    act(() => {
      store.setState({ frames: { ...frames, longTaskCount: 7, longTaskTotalMs: 600 } })
    })
    expect(within(tile('Long tasks')).getByText('1')).toBeVisible()
  })

  it('copies the long-task total since it mounted', async () => {
    const writeText = vi.fn(async () => undefined)
    ;(window as typeof window & { opencoveApi?: Window['opencoveApi'] }).opencoveApi = {
      performanceDiagnostics: {
        getSnapshot: vi.fn(async () => ({
          capturedAt: '2026-05-07T00:00:00.000Z',
          platform: 'win32',
          arch: 'x64',
          mainPid: 1,
          processTree: { status: 'available', rootPid: 1, sampledProcessCount: 1, message: null },
          processes: [],
          processSummary: [],
          electronMetrics: [],
          notes: [],
        })),
      },
      clipboard: { readText: vi.fn(async () => ''), writeText },
    } as unknown as Window['opencoveApi']
    const store = seeded.writable!
    const frames = {
      sampleCount: 1,
      frameP95Ms: 1,
      frameMaxMs: 1,
      longTaskCount: 5,
      longTaskTotalMs: 400,
    }
    store.setState({ frames })
    seeded.live = { count: 5, totalMs: 400 }

    render(
      <DiagnosticsSection
        headerButtonEnabled={false}
        onChangeHeaderButtonEnabled={vi.fn()}
        onReportIssue={vi.fn()}
      />,
    )
    act(() => {
      store.setState({ frames: { ...frames, longTaskCount: 7, longTaskTotalMs: 520 } })
    })
    await waitFor(() => expect(screen.getByTestId('settings-diagnostics-copy')).toBeEnabled())
    fireEvent.click(screen.getByTestId('settings-diagnostics-copy'))

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    const report = JSON.parse(writeText.mock.calls[0]?.[0] as string)
    expect(report.renderer.frames).toMatchObject({ longTaskCount: 2, longTaskTotalMs: 120 })
  })
})
