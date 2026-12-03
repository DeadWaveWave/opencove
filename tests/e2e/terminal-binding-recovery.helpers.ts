export async function recoveredTerminalHasFreshOutput({
  nodeId,
  sessionId,
  marker,
}: {
  nodeId: string
  sessionId: string
  marker: string
}): Promise<boolean> {
  const api = window.__opencoveTerminalSelectionTestApi!
  const snapshot = await window.opencoveApi.pty.presentationSnapshot({ sessionId })
  const grid = api.getSize(nodeId)
  const proposed = api.getProposedGeometry(nodeId)
  const output = `${marker}_INPUT_OK`
  // ConPTY can leave stale cells after the output or soft-wrap it across rows.
  // Search logical lines for the shell-assembled token, which is absent from the command echo.
  const buffer = api.getBufferText(nodeId, output)
  return (
    buffer !== null &&
    buffer.markerAbsoluteLine !== null &&
    snapshot.serializedScreen.includes(output) &&
    grid?.cols === snapshot.cols &&
    grid?.rows === snapshot.rows &&
    grid?.cols === proposed?.cols &&
    grid?.rows === proposed?.rows
  )
}

export interface TerminalFitBoxReading {
  clientWidth: number
  clientHeight: number
  /** The box xterm fits into: the container's client size minus the `.xterm` padding. */
  fitWidth: number | null
  fitHeight: number | null
  grid: { cols: number; rows: number } | null
  contentWidth: number | null
  contentHeight: number | null
  horizontalOverflowPx: number | null
  verticalOverflowPx: number | null
}

/**
 * Measures the terminal grid against the box xterm fits into (page-side, so it must stay
 * self-contained). Padding is read from the `.xterm` element, the one FitAddon reads it from.
 */
export function readTerminalFitBox({ nodeId }: { nodeId: string }): TerminalFitBoxReading | null {
  const container = document.querySelector(`[data-id="${nodeId}"] .terminal-node__terminal`)
  if (!(container instanceof HTMLElement)) {
    return null
  }
  const api = window.__opencoveTerminalSelectionTestApi
  const grid = api?.getSize(nodeId) ?? null
  const metrics = api?.getRenderMetrics?.(nodeId) ?? null
  const xterm = container.querySelector('.xterm')
  const style = xterm instanceof HTMLElement ? window.getComputedStyle(xterm) : null
  const px = (property: string) =>
    style ? Number.parseFloat(style.getPropertyValue(property)) : NaN
  const horizontalPadding = px('padding-left') + px('padding-right')
  const verticalPadding = px('padding-top') + px('padding-bottom')
  const fitWidth = Number.isFinite(horizontalPadding)
    ? container.clientWidth - horizontalPadding
    : null
  const fitHeight = Number.isFinite(verticalPadding)
    ? container.clientHeight - verticalPadding
    : null
  const screen =
    container.querySelector('.xterm-screen canvas') ?? container.querySelector('.xterm-screen')
  const screenRect = screen instanceof HTMLElement ? screen.getBoundingClientRect() : null
  const contentWidth =
    grid && metrics?.cssCellWidth && metrics.cssCellWidth > 0
      ? grid.cols * metrics.cssCellWidth
      : (screenRect?.width ?? null)
  const contentHeight =
    grid && metrics?.cssCellHeight && metrics.cssCellHeight > 0
      ? grid.rows * metrics.cssCellHeight
      : (screenRect?.height ?? null)

  return {
    clientWidth: container.clientWidth,
    clientHeight: container.clientHeight,
    fitWidth,
    fitHeight,
    grid,
    contentWidth,
    contentHeight,
    horizontalOverflowPx:
      contentWidth === null || fitWidth === null ? null : Math.max(0, contentWidth - fitWidth),
    verticalOverflowPx:
      contentHeight === null || fitHeight === null ? null : Math.max(0, contentHeight - fitHeight),
  }
}
