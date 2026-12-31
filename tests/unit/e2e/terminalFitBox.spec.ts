// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readTerminalFitBox } from '../../e2e/terminal-binding-recovery.helpers'

function mountTerminal({
  xtermPadding,
  containerPadding = '0px',
  clientWidth = 400,
  clientHeight = 300,
}: {
  xtermPadding: string | null
  containerPadding?: string
  clientWidth?: number
  clientHeight?: number
}): void {
  document.body.innerHTML = `
    <div data-id="n1"><div class="terminal-node__terminal" style="padding:${containerPadding}">
      ${xtermPadding === null ? '' : `<div class="xterm" style="padding:${xtermPadding}"></div>`}
    </div></div>`
  const container = document.querySelector('.terminal-node__terminal') as HTMLElement
  Object.defineProperty(container, 'clientWidth', { configurable: true, value: clientWidth })
  Object.defineProperty(container, 'clientHeight', { configurable: true, value: clientHeight })
}

function stubApi(grid: { cols: number; rows: number }, cell: { w: number; h: number }): void {
  vi.stubGlobal('__opencoveTerminalSelectionTestApi', undefined)
  window.__opencoveTerminalSelectionTestApi = {
    getSize: () => grid,
    getRenderMetrics: () => ({ cssCellWidth: cell.w, cssCellHeight: cell.h }),
  } as never
}

describe('readTerminalFitBox', () => {
  afterEach(() => {
    delete window.__opencoveTerminalSelectionTestApi
    document.body.innerHTML = ''
  })

  it('measures the grid against the container minus the .xterm padding', () => {
    mountTerminal({ xtermPadding: '4px 8px' })
    stubApi({ cols: 40, rows: 20 }, { w: 9, h: 15 })

    const reading = readTerminalFitBox({ nodeId: 'n1' })

    // Asymmetric on purpose: 4px top and bottom, 8px left and right.
    expect(reading?.fitWidth).toBe(384)
    expect(reading?.fitHeight).toBe(292)
    expect(reading?.contentHeight).toBe(300)
    expect(reading?.verticalOverflowPx).toBe(8)
    expect(reading?.horizontalOverflowPx).toBe(0)
  })

  it('reads the padding from .xterm, not from the container', () => {
    mountTerminal({ xtermPadding: '0px', containerPadding: '8px' })
    stubApi({ cols: 40, rows: 20 }, { w: 9, h: 15 })

    expect(readTerminalFitBox({ nodeId: 'n1' })?.verticalOverflowPx).toBe(0)
  })

  it('reports no overflow measurement, never zero, when the .xterm padding cannot be read', () => {
    mountTerminal({ xtermPadding: null })
    stubApi({ cols: 40, rows: 20 }, { w: 9, h: 15 })

    const reading = readTerminalFitBox({ nodeId: 'n1' })

    expect(reading?.fitHeight).toBeNull()
    expect(reading?.verticalOverflowPx).toBeNull()
  })

  it.each(['auto', 'calc(var(--missing) * 1px)'])(
    'reports no measurement, never a zero-padding one, when the .xterm padding is %s',
    padding => {
      mountTerminal({ xtermPadding: padding })
      stubApi({ cols: 40, rows: 20 }, { w: 9, h: 15 })

      const reading = readTerminalFitBox({ nodeId: 'n1' })

      expect(reading?.fitWidth).toBeNull()
      expect(reading?.fitHeight).toBeNull()
      expect(reading?.verticalOverflowPx).toBeNull()
    },
  )
})
