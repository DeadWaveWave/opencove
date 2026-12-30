import type { Terminal } from '@xterm/xterm'
import { resolveTerminalRasterScale, type TerminalRasterScale } from './terminalZoomRasterPolicy'

export type TerminalRasterScaleResolver = (input: {
  canvasZoom: number
  currentScale: number
}) => TerminalRasterScale

export type TerminalRasterScaleTarget = {
  setRasterScale: (scale: TerminalRasterScale) => boolean | undefined
}

export type TerminalRasterScaleController = {
  readonly currentScale: TerminalRasterScale
  dispose: () => void
  setViewportInteractionActive: (active: boolean) => void
  setViewportZoom: (viewportZoom: number) => void
}

const terminalRasterScaleControllers = new WeakMap<Terminal, TerminalRasterScaleController>()

/**
 * Owns the raster scale of one terminal. A new scale draws all its text again, so during a viewport
 * interaction the controller only remembers the zoom, and applies the last one when that ends.
 */
export function installTerminalRasterScaleController({
  terminal,
  target,
  initialViewportZoom,
  resolveRasterScale = resolveTerminalRasterScale,
  onScaleChange,
}: {
  terminal: Terminal
  target: TerminalRasterScaleTarget
  initialViewportZoom: number
  resolveRasterScale?: TerminalRasterScaleResolver
  onScaleChange?: (scale: TerminalRasterScale) => void
}): TerminalRasterScaleController {
  let currentScale: TerminalRasterScale = 1
  let viewportZoom = initialViewportZoom
  let isViewportInteractionActive = false
  let isDisposed = false

  const applyViewportZoom = (): void => {
    if (isDisposed || isViewportInteractionActive) {
      return
    }

    const nextScale = resolveRasterScale({ canvasZoom: viewportZoom, currentScale })
    if (nextScale === currentScale) {
      onScaleChange?.(currentScale)
      return
    }

    try {
      if (target.setRasterScale(nextScale) !== true) {
        return
      }
    } catch {
      return
    }

    currentScale = nextScale
    onScaleChange?.(currentScale)
  }

  const controller: TerminalRasterScaleController = {
    get currentScale() {
      return currentScale
    },
    dispose: () => {
      if (isDisposed) {
        return
      }

      isDisposed = true
      if (terminalRasterScaleControllers.get(terminal) === controller) {
        terminalRasterScaleControllers.delete(terminal)
      }
    },
    setViewportInteractionActive: active => {
      isViewportInteractionActive = active
      applyViewportZoom()
    },
    setViewportZoom: nextViewportZoom => {
      viewportZoom = nextViewportZoom
      applyViewportZoom()
    },
  }

  terminalRasterScaleControllers.set(terminal, controller)
  applyViewportZoom()
  return controller
}

export function setTerminalRasterViewportZoom(
  terminal: Terminal | null,
  viewportZoom: number,
): void {
  if (!terminal) {
    return
  }

  terminalRasterScaleControllers.get(terminal)?.setViewportZoom(viewportZoom)
}

export function setTerminalRasterViewportInteractionActive(
  terminal: Terminal | null,
  active: boolean,
): void {
  if (!terminal) {
    return
  }

  terminalRasterScaleControllers.get(terminal)?.setViewportInteractionActive(active)
}
