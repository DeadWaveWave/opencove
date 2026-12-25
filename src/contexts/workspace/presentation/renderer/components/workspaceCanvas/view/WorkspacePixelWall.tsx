import React, { memo, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useStoreApi, type Node } from '@xyflow/react'
import { useShellWallCovered, useShellWallLayer } from '@app/renderer/shell/shellWallLayer'
import { useShowcaseMode } from '@app/renderer/shell/showcase/showcaseMode'
import { getPtyEventHub } from '@app/renderer/shell/utils/ptyEventHub'
import type { TerminalNodeData } from '../../../types'
import { createPixelFrameScheduler, PIXEL_FRAME_RATE } from './pixelLayer/scheduler'
import { fillWallCells } from './pixelWall/wallCells'
import { createRippleField, rippleRadius, BEACON_INTERVAL_MS } from './pixelWall/ripples'
import { createWindowGlints } from './windowSignals/windowGlints'
import { subscribeWindowSignal } from './windowSignals/windowSignalEvents'
import { projectWallGlass, readWallGlassRadius } from './pixelWall/wallGlass'
import {
  packWallChrome,
  placeWallViewport,
  resolveWallChrome,
  type WallPlacement,
  type WallScreenRect,
} from './pixelWall/wallChrome'
import { createPixelWallController } from './pixelWall/wallController'
import type { WallFrame } from './pixelWall/wallFrame'
import { createWallGl } from './pixelWall/wallGl'
import { createWall2d } from './pixelWall/wall2d'
import { recordWallFrame } from './pixelWall/wallProbe'
import { resolveWallGrid } from './pixelWall/wallGrid'
import { resolveWallLattice, WALL_DOT, WALL_REST_STEP } from './pixelWall/wallLattice'
import { readWallLightPalette, readWallPalette } from './pixelWall/wallPalette'
import { placeLightsOnPlates, type WallRect } from './pixelWall/wallPlates'
import { createWallWindowTracker } from './pixelWall/wallWindows'
import { observeWallFocus } from './pixelWall/wallFocusApi'

/** Showcase mode's currents drift this many times faster. */
const SHOWCASE_CURRENT_SPEED = 4
/** The currents lie deep under the canvas: they follow this share of a pan. */
const CURRENT_DEPTH = 0.35
/** Frames a second when the dots are painted on the CPU, which text you are typing needs first. */
const FALLBACK_FRAME_RATE = 12
const FALLBACK_TYPING_FRAME_RATE = 2
const TYPING_PAUSE_MS = 600
const NO_PLATES: readonly WallRect[] = []

/**
 * The water the canvas lies on: a lattice of dots, dark until something lights it. Ambient motion
 * follows the decorative frame scheduler (30fps focused; one still frame while the window is not
 * in front; none while hidden or with reduced motion); a pan or zoom repaints on the next display
 * frame, so the dots never trail windows. A window that works, waits for you, failed or has just
 * finished lights the water around it. That light is meaningful, so it keeps moving with the
 * ambient motion off; reduced motion or signals off holds it at a fixed level.
 *
 * In the app the wall fills the window (Tide): it is painted into the shell's wall layer, and
 * the top bar and sidebar float on it as frosted glass with the same cap as behind windows.
 */
export const WorkspacePixelWall = memo(function WorkspacePixelWall({
  ambient = true,
  signals = true,
  plates = NO_PLATES,
}: {
  /** 「背景动态」: currents and cursor light. Off, the wall holds still and paints only on change. */
  ambient?: boolean
  /** Work light in motion and waves, which follow the Agent working effect switch. */
  signals?: boolean
  /** The Spaces' frames on the canvas, which are solid from afar: light starts at their edges. */
  plates?: readonly WallRect[]
}): React.JSX.Element | null {
  const store = useStoreApi<Node<TerminalNodeData>>()
  const layer = useShellWallLayer()
  const covered = useShellWallCovered()
  const coveredRef = useRef(covered)
  // Showcase mode: the wall keeps moving even with ambient motion off, and drifts faster.
  const showcase = useShowcaseMode()
  const showcaseRef = useRef(showcase)
  const ambientRef = useRef(ambient)
  const signalsRef = useRef(signals)
  signalsRef.current = signals
  const platesRef = useRef(plates)
  const repaintRef = useRef<(() => void) | null>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const glRef = useRef<HTMLCanvasElement>(null)
  const fallbackRef = useRef<HTMLCanvasElement>(null)

  useLayoutEffect(() => {
    const host = hostRef.current
    const glCanvas = glRef.current
    const fallbackCanvas = fallbackRef.current
    if (!host || !glCanvas || !fallbackCanvas) {
      return
    }
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    let reducedMotion = media.matches
    const still = () => reducedMotion || (!ambientRef.current && !showcaseRef.current)
    let palette = readWallPalette(host)
    let lights = readWallLightPalette(host)
    let glassRadius = readWallGlassRadius(host)
    let glassRects: Float32Array | undefined
    let chromeRects: Float32Array | undefined
    const initial = store.getState()
    // The flow transform is measured from the canvas (React Flow's root, which it records after
    // mounting); the wall may be larger: the window.
    // Cached placement keeps pointer events free of layout reads.
    let wallLeft = 0
    let wallTop = 0
    let spot: { x: number; y: number } | null = null
    const readPlacement = (): WallPlacement => {
      const wall = host.getBoundingClientRect()
      wallLeft = wall.left
      wallTop = wall.top
      const canvas = store.getState().domNode?.getBoundingClientRect() ?? wall
      return {
        width: host.clientWidth,
        height: host.clientHeight,
        canvas: {
          x: canvas.left - wall.left,
          y: canvas.top - wall.top,
          width: canvas.width,
          height: canvas.height,
        },
      }
    }
    let [x, y, zoom] = initial.transform
    let placement = readPlacement()
    let chrome: WallScreenRect[] = []
    const measure = () => {
      placement = readPlacement()
      chrome = resolveWallChrome(placement)
      // Before the first frame the host shows the resting dots of this view, drawn by CSS, which
      // the first WebGL frame then continues.
      const resting = resolveWallLattice(placeWallViewport({ x, y, zoom }, placement))
      host.style.setProperty('--cove-wall-dots', `${resting.pitch * WALL_REST_STEP}px`)
      host.style.setProperty('--cove-wall-origin-x', `${resting.originX - WALL_DOT / 2}px`)
      host.style.setProperty('--cove-wall-origin-y', `${resting.originY - WALL_DOT / 2}px`)
    }
    measure()
    let nodes = initial.nodes
    const tracker = createWallWindowTracker(initial.nodes?.map(node => node.id) ?? [])
    tracker.sync(initial.nodeLookup, performance.now())
    let cells: Uint8ClampedArray | undefined
    let screenCell = 0
    let lightsAnimating = false
    const current = { x: 0, y: 0 }
    const ripples = createRippleField()
    const glints = createWindowGlints(() => store.getState().domNode ?? document)

    const buildFrame = (now: number | null): WallFrame => {
      const view = placeWallViewport({ x, y, zoom }, placement)
      const { width, height } = view
      const grid = resolveWallGrid(view)
      const ambientSeconds = now === null || still() ? null : now / 1000
      const lit = tracker.resolve(
        now === null || reducedMotion || !signalsRef.current ? null : now,
        lights,
      )
      const signalTime = now !== null && !reducedMotion && signalsRef.current ? now : null
      if (signalTime === null) {
        ripples.clear()
      }
      const canvasView = {
        x,
        y,
        zoom,
        width: placement.canvas.width,
        height: placement.canvas.height,
      }
      const pulsing = signalTime === null ? [] : tracker.waiting(canvasView)
      for (const { id, center, rect } of pulsing) {
        ripples.emit(`waiting:${id}`, center, lights.waiting, signalTime!, {
          type: 'beacon',
          initialRadius: rippleRadius(rect),
          minIntervalMs: BEACON_INTERVAL_MS,
        })
      }
      const waves = signalTime === null ? [] : ripples.sample(signalTime)
      glints.update(tracker.frames(), coveredRef.current ? [] : waves)
      lightsAnimating = lit.animating || waves.length > 0 || pulsing.length > 0
      // Under a sheet that covers the canvas (settings) the whole wall is behind glass and the
      // windows are hidden, so it frosts everything and draws no window glass.
      const frosted = coveredRef.current ? [{ x: 0, y: 0, width, height }] : chrome
      cells = fillWallCells(grid, palette, ambientSeconds, {
        out: cells,
        windows: placeLightsOnPlates(lit.windows, platesRef.current),
        ripples: waves,
        chrome: frosted,
        current,
        currentSpeed: showcaseRef.current ? SHOWCASE_CURRENT_SPEED : 1,
        // Cursor light follows the ambient setting even when showcase moves the currents.
        spot: ambientRef.current && ambientSeconds !== null ? spot : null,
      })
      const glass = projectWallGlass(
        coveredRef.current ? [] : lit.windows,
        view,
        glassRadius,
        glassRects,
      )
      glassRects = glass.rects
      const chromeGlass = packWallChrome(frosted, chromeRects)
      chromeRects = chromeGlass.rects
      recordWallFrame(cells, {
        animated: ambientSeconds !== null || lightsAnimating,
        lights: lit.windows,
        glassCount: glass.count,
        glass,
        chrome: chromeGlass,
        rippleCount: waves.length,
        rippleKeys: waves.map(wave => wave.key ?? ''),
        covered: coveredRef.current,
      })
      if (grid.screenCell !== screenCell) {
        screenCell = grid.screenCell
        host.dataset.coveWallCell = screenCell.toFixed(2)
      }
      return {
        grid,
        cells,
        lattice: resolveWallLattice(view),
        ground: palette.cell,
        dot: palette.dot,
        glass,
        chrome: chromeGlass,
        width,
        height,
        dpr: Math.min(2, window.devicePixelRatio || 1),
      }
    }

    let lastKeyAt = Number.NEGATIVE_INFINITY
    const onKeyDown = () => {
      lastKeyAt = performance.now()
    }
    let scheduler: ReturnType<typeof createPixelFrameScheduler> | null = null
    const controller = createPixelWallController({
      createGl: callbacks => createWallGl(glCanvas, callbacks),
      fallback: createWall2d(fallbackCanvas),
      buildFrame,
      onChange: ({ renderer, state }) => {
        host.dataset.coveWallRenderer = renderer
        host.dataset.coveWallState = state
      },
      requestRender: () => scheduler?.invalidate({ immediate: true }),
    })
    const activeScheduler = createPixelFrameScheduler({
      requestFrame: callback => window.requestAnimationFrame(callback),
      cancelFrame: id => window.cancelAnimationFrame(id),
      draw: now =>
        controller.render(now) &&
        !reducedMotion &&
        (ambientRef.current || showcaseRef.current || lightsAnimating),
      // A window behind other apps rests on one still frame: no rAF loop, no timer.
      unfocused: 'still',
      focusedRate: () => {
        if (host.dataset.coveWallRenderer !== '2d') {
          return PIXEL_FRAME_RATE.focused
        }
        const typing = performance.now() - lastKeyAt < TYPING_PAUSE_MS
        return typing ? FALLBACK_TYPING_FRAME_RATE : FALLBACK_FRAME_RATE
      },
    })
    scheduler = activeScheduler
    const repaint = () => {
      if (reducedMotion || !signalsRef.current || coveredRef.current) {
        glints.clear()
      }
      activeScheduler.invalidate({ immediate: true })
    }
    repaintRef.current = repaint

    const resizeObserver =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver(() => {
            // The window, or the canvas inside it as the sidebar opens and closes.
            measure()
            repaint()
          })
        : null
    resizeObserver?.observe(host)
    let flow: HTMLElement | null = null
    // Follows React Flow's root: the canvas can move inside the window without the window moving.
    const observeFlow = (next: HTMLElement | null) => {
      if (next === flow) {
        return false
      }
      if (flow && flow !== host) {
        resizeObserver?.unobserve(flow)
      }
      flow = next
      if (flow && flow !== host) {
        resizeObserver?.observe(flow)
      }
      return true
    }
    observeFlow(initial.domNode)
    const unsubscribeStore = store.subscribe(state => {
      if (observeFlow(state.domNode)) {
        measure()
        repaint()
      }
      const [nextX, nextY, nextZoom] = state.transform
      const moved = nextX !== x || nextY !== y || nextZoom !== zoom
      // Windows moving or resizing move the glass the wall must keep calm behind.
      const windowsChanged = state.nodes !== nodes
      if (windowsChanged) {
        nodes = state.nodes
        tracker.sync(state.nodeLookup, performance.now())
      }
      if (moved || windowsChanged) {
        // Whatever was in the middle of the canvas went this far; the currents follow part of it.
        const middleX = placement.canvas.width / 2
        const middleY = placement.canvas.height / 2
        current.x -= CURRENT_DEPTH * (((middleX - x) / zoom) * nextZoom + nextX - middleX)
        current.y -= CURRENT_DEPTH * (((middleY - y) / zoom) * nextZoom + nextY - middleY)
        x = nextX
        y = nextY
        zoom = nextZoom
        repaint()
      }
    })
    const onThemeChange = () => {
      palette = readWallPalette(host)
      lights = readWallLightPalette(host)
      glassRadius = readWallGlassRadius(host)
      repaint()
    }
    // Output only brightens a light; without a PTY bridge there is nothing to observe.
    const unsubscribeOutput = window.opencoveApi?.pty
      ? getPtyEventHub().onData(event => {
          if (reducedMotion || !signalsRef.current || !event.data) {
            return
          }
          const at = performance.now()
          const source = tracker.observeOutput(event.sessionId, at)
          if (!source || reducedMotion || !signalsRef.current) {
            return
          }
          // A ripple only says output arrived; it never implies a tool call or success.
          ripples.emit(source.id, source.center, lights.working, at, {
            initialRadius: rippleRadius(source.rect),
          })
          activeScheduler.invalidate()
        })
      : () => undefined
    const unsubscribeSignals = subscribeWindowSignal(({ kind, nodeId }) => {
      const source = tracker.find(nodeId)
      if (!source || reducedMotion || !signalsRef.current) {
        return
      }
      const at = performance.now()
      const options = {
        initialRadius: rippleRadius(source.rect),
        sourceId: nodeId,
        glint: `rgb(${lights.done.join(' ')})`,
      }
      if (kind === 'complete') {
        ripples.emit(`complete:${nodeId}`, source.center, lights.done, at, {
          ...options,
          type: 'complete',
        })
        ripples.emit(`crest:${nodeId}`, source.center, [255, 255, 255], at, {
          ...options,
          type: 'crest',
        })
      } else {
        ripples.emit(`fail:${nodeId}`, source.center, lights.failed, at, {
          ...options,
          type: 'fail',
        })
      }
      activeScheduler.invalidate({ immediate: true })
    })
    const onMotionChange = () => {
      reducedMotion = media.matches
      if (reducedMotion) {
        ripples.clear()
      }
      repaint()
    }
    const syncVisibility = () => {
      const visible = document.visibilityState !== 'hidden'
      if (!visible) {
        glints.clear()
      }
      activeScheduler.setVisible(visible)
    }
    const windowFocus = observeWallFocus(focused => activeScheduler.setFocused(focused))
    window.addEventListener('opencove-theme-changed', onThemeChange)
    media.addEventListener('change', onMotionChange)
    document.addEventListener('visibilitychange', syncVisibility)
    // Ambient frames consume the latest pointer; pointer events do not schedule extra frames.
    const onPointerMove = (event: PointerEvent) => {
      spot = { x: event.clientX - wallLeft, y: event.clientY - wallTop }
    }
    const onPointerOut = (event: PointerEvent) => {
      if (!event.relatedTarget) {
        spot = null
      }
    }
    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('pointerout', onPointerOut)
    // Captured, because a terminal keeps its keys to itself.
    window.addEventListener('keydown', onKeyDown, { capture: true, passive: true })
    activeScheduler.setFocused(windowFocus.isFocused())
    syncVisibility()
    repaint()

    return () => {
      unsubscribeStore()
      unsubscribeOutput()
      unsubscribeSignals()
      resizeObserver?.disconnect()
      window.removeEventListener('opencove-theme-changed', onThemeChange)
      media.removeEventListener('change', onMotionChange)
      document.removeEventListener('visibilitychange', syncVisibility)
      windowFocus.dispose()
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerout', onPointerOut)
      window.removeEventListener('keydown', onKeyDown, { capture: true })
      repaintRef.current = null
      activeScheduler.dispose()
      glints.clear()
      controller.dispose()
    }
  }, [layer, store])

  useLayoutEffect(() => {
    ambientRef.current = ambient
    repaintRef.current?.()
  }, [ambient, signals])

  useLayoutEffect(() => {
    platesRef.current = plates
    repaintRef.current?.()
  }, [plates])

  useLayoutEffect(() => {
    coveredRef.current = covered
    repaintRef.current?.()
  }, [covered])

  useLayoutEffect(() => {
    showcaseRef.current = showcase
    repaintRef.current?.()
  }, [showcase])

  // Inside the app the layer mounts with the shell; until then there is nowhere to paint.
  if (layer === null) {
    return null
  }
  const wall = (
    <div
      ref={hostRef}
      className="workspace-pixel-wall"
      data-testid="workspace-pixel-wall"
      aria-hidden="true"
    >
      <canvas
        ref={glRef}
        className="workspace-pixel-wall__surface workspace-pixel-wall__surface--gl"
      />
      <canvas
        ref={fallbackRef}
        className="workspace-pixel-wall__surface workspace-pixel-wall__surface--2d"
        hidden
      />
    </div>
  )
  return layer ? createPortal(wall, layer) : wall
})
