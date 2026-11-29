import React from 'react'
import { act, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WritableRendererDiagnosticsStore } from '../../../src/app/renderer/performanceDiagnostics/rendererDiagnosticsStore'
import { DiagnosticsSection } from '../../../src/contexts/settings/presentation/renderer/settingsPanel/DiagnosticsSection'

const seeded = vi.hoisted(() => ({ writable: null as WritableRendererDiagnosticsStore | null }))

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

    render(<DiagnosticsSection headerButtonEnabled={false} onChangeHeaderButtonEnabled={vi.fn()} />)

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
})
