import type { FitAddon } from '@xterm/addon-fit'
import type { Terminal } from '@xterm/xterm'
import type { TerminalRenderDimensions } from './renderServiceSafety'

type Axis = 'width' | 'height'
type TerminalWithCore = Terminal & {
  _core?: {
    _coreBrowserService?: { dpr?: number }
    _renderService?: { dimensions?: TerminalRenderDimensions }
  }
}

/** The rounding of a canvas to whole pixels, and that of the numbers it is computed with. */
const CANVAS_ROUNDING = 0.5 + 1e-6

/**
 * The cell the renderer lays out with. The DOM renderer publishes instead its canvas, rounded to
 * whole pixels, divided by the columns or rows it has laid out; a hidden terminal lays its newest
 * size out later. Its device cell is the exact one, when it accounts for that canvas: a raster scale
 * of the WebGL renderer enlarges only the device cell.
 */
function layoutCell(
  { css, device }: TerminalRenderDimensions,
  axis: Axis,
  dpr: number,
): number | undefined {
  const published = css?.cell?.[axis]
  if (!published) {
    return published
  }
  const cell = (device?.cell?.[axis] ?? 0) / dpr
  const canvas = css?.canvas?.[axis] ?? 0
  const count = Math.round(canvas / published)
  return cell > 0 && Math.abs(cell * count - canvas) <= CANVAS_ROUNDING ? cell : published
}

/**
 * Makes the proposal a function of the frame and the font alone. FitAddon divides the free space
 * by the published cell, so with the DOM renderer the same frame could give 99 columns to a
 * terminal of 56 and 100 to one of 99: a second measurement of an unchanged frame resized the PTY.
 */
export function installFrameOnlyFitProposal(terminal: Terminal, fitAddon: FitAddon): void {
  if (typeof fitAddon.proposeDimensions !== 'function') {
    return
  }

  const proposeDimensions = fitAddon.proposeDimensions.bind(fitAddon)
  fitAddon.proposeDimensions = () => {
    const core = (terminal as TerminalWithCore)._core
    const dimensions = core?._renderService?.dimensions
    const cell = dimensions?.css?.cell
    const dpr = core?._coreBrowserService?.dpr
    if (!dimensions || !cell || !dpr) {
      return proposeDimensions()
    }
    // FitAddon reads this object and nothing else does before it is put back.
    const published = { ...cell }
    cell.width = layoutCell(dimensions, 'width', dpr)
    cell.height = layoutCell(dimensions, 'height', dpr)
    try {
      return proposeDimensions()
    } finally {
      Object.assign(cell, published)
    }
  }
}
