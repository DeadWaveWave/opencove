import { describe, expect, it, vi } from 'vitest'
import type { Terminal } from '@xterm/xterm'
import {
  installTerminalRasterScaleController,
  setTerminalRasterViewportInteractionActive,
  setTerminalRasterViewportZoom,
} from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/terminalRasterScaleController'

describe('terminal raster scale controller', () => {
  it('applies discrete scales and keeps failed transitions retryable', () => {
    const target = { setRasterScale: vi.fn(() => true) }
    const controller = installTerminalRasterScaleController({
      terminal: {} as Terminal,
      target,
      initialViewportZoom: 1.06,
    })

    expect(controller.currentScale).toBe(1.25)
    expect(target.setRasterScale).toHaveBeenCalledWith(1.25)

    target.setRasterScale.mockImplementationOnce(() => {
      throw new Error('texture allocation failed')
    })
    controller.setViewportZoom(1.26)
    expect(controller.currentScale).toBe(1.25)

    controller.setViewportZoom(1.26)
    expect(controller.currentScale).toBe(1.5)
    expect(target.setRasterScale).toHaveBeenLastCalledWith(1.5)
  })

  it('injects the scale decision while committing only applied values', () => {
    const target = { setRasterScale: vi.fn(() => true) }
    const resolveRasterScale = vi.fn(() => 1.75 as const)
    const controller = installTerminalRasterScaleController({
      terminal: {} as Terminal,
      target,
      initialViewportZoom: 1.06,
      resolveRasterScale,
    })

    expect(resolveRasterScale).toHaveBeenCalledWith({ canvasZoom: 1.06, currentScale: 1 })
    expect(target.setRasterScale).toHaveBeenCalledWith(1.75)
    expect(controller.currentScale).toBe(1.75)
  })

  it('keeps xterm and backend PTY geometry unchanged across raster transitions', () => {
    let backendPtySize = { cols: 120, rows: 32 }
    const resizeBackendPty = vi.fn((cols: number, rows: number) => {
      backendPtySize = { cols, rows }
    })
    const terminalGeometry = {
      cols: 120,
      rows: 32,
      resize: vi.fn((cols: number, rows: number) => {
        terminalGeometry.cols = cols
        terminalGeometry.rows = rows
        resizeBackendPty(cols, rows)
      }),
    }
    const terminal = terminalGeometry as unknown as Terminal
    const target = { setRasterScale: vi.fn(() => true) }
    const baseline = {
      cols: terminalGeometry.cols,
      rows: terminalGeometry.rows,
      backendPtySize: { ...backendPtySize },
    }
    const controller = installTerminalRasterScaleController({
      terminal,
      target,
      initialViewportZoom: 1,
    })

    controller.setViewportZoom(1.06)
    expect(controller.currentScale).toBe(1.25)
    expect({
      cols: terminalGeometry.cols,
      rows: terminalGeometry.rows,
      backendPtySize,
    }).toEqual(baseline)

    controller.setViewportZoom(0.94)
    expect(controller.currentScale).toBe(1)
    expect({
      cols: terminalGeometry.cols,
      rows: terminalGeometry.rows,
      backendPtySize,
    }).toEqual(baseline)
    expect(terminalGeometry.resize).not.toHaveBeenCalled()
    expect(resizeBackendPty).not.toHaveBeenCalled()
  })

  it('routes viewport changes to the installed controller until disposal', () => {
    const terminal = {} as Terminal
    const target = { setRasterScale: vi.fn(() => true) }
    const controller = installTerminalRasterScaleController({
      terminal,
      target,
      initialViewportZoom: 1,
    })

    setTerminalRasterViewportZoom(terminal, 1.06)
    expect(target.setRasterScale).toHaveBeenCalledWith(1.25)

    controller.dispose()
    setTerminalRasterViewportZoom(terminal, 1.6)
    expect(target.setRasterScale).toHaveBeenCalledTimes(1)
  })

  it('keeps rejected renderer scales retryable and unpublished', () => {
    const target = { setRasterScale: vi.fn(() => false) }
    const onScaleChange = vi.fn()
    const controller = installTerminalRasterScaleController({
      terminal: {} as Terminal,
      target,
      initialViewportZoom: 1.06,
      onScaleChange,
    })

    expect(target.setRasterScale).toHaveBeenCalledWith(1.25)
    expect(controller.currentScale).toBe(1)
    expect(onScaleChange).not.toHaveBeenCalled()

    controller.setViewportZoom(1.06)
    expect(target.setRasterScale).toHaveBeenCalledTimes(2)
  })
})

// A new scale draws all text of the terminal again (#989), so a gesture may cost one, at its end.
describe('terminal raster scale during a viewport interaction', () => {
  function installDuringGesture(initialViewportZoom = 1) {
    const terminal = {} as Terminal
    const target = { setRasterScale: vi.fn(() => true) }
    const controller = installTerminalRasterScaleController({
      terminal,
      target,
      initialViewportZoom,
    })
    target.setRasterScale.mockClear()
    setTerminalRasterViewportInteractionActive(terminal, true)
    const zoomThrough = (...zooms: number[]) => {
      for (const zoom of zooms) {
        setTerminalRasterViewportZoom(terminal, zoom)
      }
    }
    const settle = () => setTerminalRasterViewportInteractionActive(terminal, false)
    return { controller, target, terminal, zoomThrough, settle }
  }

  it('applies one scale for the whole gesture, once it has settled', () => {
    const { controller, target, zoomThrough, settle } = installDuringGesture()

    zoomThrough(1.1, 1.3, 1.6, 2)
    expect(target.setRasterScale).not.toHaveBeenCalled()

    settle()
    expect(target.setRasterScale.mock.calls).toEqual([[2]])
    expect(controller.currentScale).toBe(2)
  })

  it('keeps the scale of before the gesture as the reference for hysteresis', () => {
    const { controller, target, zoomThrough, settle } = installDuringGesture(1.2)

    zoomThrough(2, 0.96)
    settle()

    expect(controller.currentScale).toBe(1.25)
    expect(target.setRasterScale).not.toHaveBeenCalled()
  })

  it('draws a terminal that appears during the gesture at the zoom it appears at', () => {
    const { terminal, zoomThrough } = installDuringGesture()
    zoomThrough(1.6)
    const target = { setRasterScale: vi.fn(() => true) }

    installTerminalRasterScaleController({ terminal, target, initialViewportZoom: 1.6 })
    expect(target.setRasterScale.mock.calls).toEqual([[1.75]])

    setTerminalRasterViewportInteractionActive(terminal, true)
    zoomThrough(1.9)
    expect(target.setRasterScale).toHaveBeenCalledTimes(1)
  })

  it('retries a failed scale when the next gesture settles', () => {
    const { controller, target, terminal, zoomThrough, settle } = installDuringGesture()
    target.setRasterScale.mockImplementationOnce(() => {
      throw new Error('texture allocation failed')
    })
    zoomThrough(1.4)
    settle()
    expect(controller.currentScale).toBe(1)

    setTerminalRasterViewportInteractionActive(terminal, true)
    settle()
    expect(controller.currentScale).toBe(1.5)
  })

  it('never reaches the renderer of a terminal that closed during the gesture', () => {
    const { controller, target, zoomThrough, settle } = installDuringGesture()

    zoomThrough(1.6)
    controller.dispose()
    settle()
    controller.setViewportInteractionActive(false)

    expect(target.setRasterScale).not.toHaveBeenCalled()
  })
})
