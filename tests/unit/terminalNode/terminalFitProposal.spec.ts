// @vitest-environment happy-dom
import { FitAddon } from '@xterm/addon-fit'
import type { Terminal } from '@xterm/xterm'
import { afterEach, describe, expect, it } from 'vitest'
import { installFrameOnlyFitProposal } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/terminalFitProposal'

type Font = { width: number; height: number; dpr: number }

/** The size calculation of xterm's DomRenderer, or of its WebglRenderer with a raster scale. */
function dimensionsOf(cols: number, rows: number, font: Font, rasterScale: number | null) {
  const { dpr } = font
  if (rasterScale !== null) {
    const layout = { width: Math.floor(font.width * dpr), height: Math.ceil(font.height * dpr) }
    const device = {
      width: Math.round(layout.width * rasterScale),
      height: Math.round(layout.height * rasterScale),
    }
    return {
      device: { cell: device },
      css: {
        canvas: {
          width: Math.round((cols * layout.width) / dpr),
          height: Math.round((rows * layout.height) / dpr),
        },
        cell: { width: layout.width / dpr, height: layout.height / dpr },
      },
    }
  }
  const device = { width: font.width * dpr, height: Math.ceil(font.height * dpr) }
  const canvas = {
    width: Math.round((device.width * cols) / dpr),
    height: Math.round((device.height * rows) / dpr),
  }
  return {
    device: { cell: device },
    css: { canvas, cell: { width: canvas.width / cols, height: canvas.height / rows } },
  }
}

function openTerminal(
  frame: { width: number; height: number },
  size: { cols: number; rows: number },
  font: Font,
  rasterScale: number | null = null,
) {
  const parent = document.createElement('div')
  Object.assign(parent.style, { width: `${frame.width}px`, height: `${frame.height}px` })
  const element = document.createElement('div')
  element.style.padding = '8px'
  parent.append(element)
  document.body.append(parent)
  const terminal = {
    ...size,
    element,
    options: { scrollback: 1000, overviewRuler: { width: 10 } },
    _core: {
      _coreBrowserService: { dpr: font.dpr },
      _renderService: { dimensions: dimensionsOf(size.cols, size.rows, font, rasterScale) },
    },
  }
  const fitAddon = new FitAddon()
  fitAddon.activate(terminal as unknown as Terminal)
  installFrameOnlyFitProposal(terminal as unknown as Terminal, fitAddon)
  return { terminal, fitAddon }
}

afterEach(() => document.body.replaceChildren())

describe('terminal fit proposal', () => {
  // 780 px of room and 7.8 px per column, as with the default font at 13 px.
  const jetBrainsMono = { width: 7.8, height: 17, dpr: 1 }

  it.each([
    jetBrainsMono,
    { width: 7.8, height: 17, dpr: 1.25 },
    // 21 columns end at 157.5 px, half a pixel from the canvas: computed as a little more than half.
    { width: 7.5, height: 17, dpr: 1.1 },
  ])('gives a frame one size, whatever size the terminal has: %o', font => {
    const frame = { width: 806, height: 478 }
    const proposals = new Set<string>()
    for (let cols = 20; cols <= 200; cols += 1) {
      const { fitAddon } = openTerminal(frame, { cols, rows: Math.ceil(cols / 3) }, font)
      proposals.add(JSON.stringify(fitAddon.proposeDimensions()))
    }
    expect([...proposals]).toHaveLength(1)
    const size = JSON.parse([...proposals][0]!)
    const { canvas } = dimensionsOf(size.cols, size.rows, font, null).css
    expect(canvas.width).toBeLessThanOrEqual(806 - 16 - 10)
    expect(canvas.height).toBeLessThanOrEqual(478 - 16)
  })

  it('knows the size that the renderer laid out, also when the terminal has a newer one', () => {
    // xterm lays out a hidden terminal later: its sizes are those of 56 columns until then.
    const { terminal, fitAddon } = openTerminal(
      { width: 806, height: 478 },
      { cols: 56, rows: 13 },
      jetBrainsMono,
    )
    expect(fitAddon.proposeDimensions()).toEqual({ cols: 100, rows: 27 })
    Object.assign(terminal, { cols: 100, rows: 27 })
    expect(fitAddon.proposeDimensions()).toEqual({ cols: 100, rows: 27 })
  })

  it('takes the layout cell of the WebGL renderer, not its scaled one, and leaves it alone', () => {
    const { terminal, fitAddon } = openTerminal(
      { width: 806, height: 478 },
      { cols: 56, rows: 13 },
      jetBrainsMono,
      2,
    )
    const { dimensions } = terminal._core._renderService
    const before = structuredClone(dimensions)
    expect(fitAddon.proposeDimensions()).toEqual({ cols: 111, rows: 27 })
    expect(dimensions).toEqual(before)
  })

  it('puts the published cell back', () => {
    const { terminal, fitAddon } = openTerminal(
      { width: 806, height: 478 },
      { cols: 56, rows: 13 },
      jetBrainsMono,
    )
    fitAddon.proposeDimensions()
    expect(terminal._core._renderService.dimensions.css.cell.width).toBe(437 / 56)
  })

  it('proposes nothing before the font is measured', () => {
    const { terminal, fitAddon } = openTerminal(
      { width: 806, height: 478 },
      { cols: 80, rows: 24 },
      { width: 0, height: 0, dpr: 1 },
    )
    expect(fitAddon.proposeDimensions()).toBeUndefined()
    // The font is known, but the renderer has not laid out with it yet.
    terminal._core._renderService.dimensions.device.cell.width = 7.8
    expect(fitAddon.proposeDimensions()).toBeUndefined()
  })

  it('leaves a test double without xterm internals to FitAddon', () => {
    const fitAddon = { proposeDimensions: () => ({ cols: 80, rows: 24 }) }
    installFrameOnlyFitProposal({} as never, fitAddon as never)
    expect(fitAddon.proposeDimensions()).toEqual({ cols: 80, rows: 24 })
    expect(() => installFrameOnlyFitProposal({} as never, {} as never)).not.toThrow()
  })
})
