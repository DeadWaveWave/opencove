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

/**
 * The cell the renderer lays out with. The DOM renderer publishes instead its canvas, rounded to
 * whole pixels, divided by the current columns or rows. Its device cell is the exact one, when it
 * accounts for that canvas: a raster scale of the WebGL renderer enlarges only the device cell.
 */
function exactCell(
  dimensions: TerminalRenderDimensions,
  axis: Axis,
  count: number,
  dpr: number,
): number | null {
  const cell = (dimensions.device?.cell?.[axis] ?? 0) / dpr
  const canvas = dimensions.css?.canvas?.[axis] ?? 0
  return cell > 0 && Math.abs(cell * count - canvas) <= 0.5 ? cell : null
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
    cell.width = exactCell(dimensions, 'width', terminal.cols, dpr) ?? cell.width
    cell.height = exactCell(dimensions, 'height', terminal.rows, dpr) ?? cell.height
    try {
      return proposeDimensions()
    } finally {
      Object.assign(cell, published)
    }
  }
}
