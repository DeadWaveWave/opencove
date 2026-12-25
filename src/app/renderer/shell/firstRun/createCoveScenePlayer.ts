import { createPixelFrameScheduler } from '@contexts/workspace/presentation/renderer'
import {
  readCoveScenePalette,
  resolveCoveSceneSize,
  STILL_TIME,
  type CoveScenePalette,
  type CoveSceneSize,
} from './coveScene'
import { createCoveSceneGl } from './coveSceneGl'
import { renderCoveStill } from './coveSceneStill'

/** How long the light takes to rise when the scene opens. */
const DAWN_SECONDS = 1.8
/** A resize repaints the still once it has paused; the picture stretches with the window until then. */
const STILL_RESIZE_MS = 120
/** A stalled or hidden stretch of time moves the water by at most this. */
const MAX_STEP_SECONDS = 0.1

export interface CoveScenePlayer {
  setFocused: (focused: boolean) => void
  /** Hidden behind something that covers it: the scene keeps its picture and stops. */
  setCovered: (covered: boolean) => void
  dispose: () => void
}

/**
 * Plays the scene in `host`: on WebGL at the decorative frame rate, or, without a GPU, as one still
 * picture on Canvas 2D. The two paint on separate canvases, since a canvas keeps its first context;
 * the still also stands in while a lost GPU context is restored.
 */
export function createCoveScenePlayer(host: HTMLElement): CoveScenePlayer {
  const addCanvas = (): HTMLCanvasElement => {
    const canvas = document.createElement('canvas')
    host.append(canvas)
    return canvas
  }
  const still = addCanvas()
  const live = addCanvas()

  let size: CoveSceneSize = readSize()
  let palette: CoveScenePalette = readCoveScenePalette(host)
  let time = STILL_TIME
  let dawn = 0
  let last: number | null = null
  let focused = true
  let covered = false

  const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null

  const gl = createCoveSceneGl(live, {
    onLost: () => {
      isLive = false
      show()
    },
    onRestored: () => {
      isLive = true
      show()
    },
  })
  let isLive = gl !== null

  const scheduler = createPixelFrameScheduler({
    draw: now => {
      if (!isLive || !gl) {
        paintStill()
        return false
      }
      const isStill = motion?.matches === true
      // Out of focus the scheduler paints one last frame, which must not be a half-risen sun.
      if (isStill || !focused) {
        dawn = 1
      }
      const step = last === null ? 0 : Math.min(MAX_STEP_SECONDS, (now - last) / 1000)
      last = now
      time += step
      dawn = Math.min(1, dawn + step / DAWN_SECONDS)
      gl.draw({ size, palette, time: isStill ? STILL_TIME : time, dawn: 1 - (1 - dawn) ** 3 })
      return !isStill
    },
    requestFrame: callback => window.requestAnimationFrame(callback),
    cancelFrame: id => window.cancelAnimationFrame(id),
    unfocused: 'still',
  })

  function readSize(): CoveSceneSize {
    return resolveCoveSceneSize(host.clientWidth, host.clientHeight, window.devicePixelRatio || 1)
  }

  function paintStill(): void {
    still.width = size.width
    still.height = size.height
    const pixels = new Uint8ClampedArray(renderCoveStill(size, palette).buffer)
    still.getContext('2d')?.putImageData(new ImageData(pixels, size.width, size.height), 0, 0)
  }

  function show(): void {
    live.hidden = !isLive
    still.hidden = isLive
    host.dataset.coveSceneRenderer = isLive ? 'webgl' : 'still'
    scheduler.invalidate({ immediate: true })
  }

  const syncVisibility = (): void => {
    scheduler.setVisible(!covered && document.visibilityState !== 'hidden')
    last = null
  }

  let resizeTimer: number | null = null
  const resize = (): void => {
    const next = readSize()
    if (next.width === size.width && next.height === size.height && next.cell === size.cell) {
      return
    }
    size = next
    scheduler.invalidate({ immediate: true })
  }
  const onResize = (): void => {
    if (isLive) {
      resize()
      return
    }
    window.clearTimeout(resizeTimer ?? undefined)
    resizeTimer = window.setTimeout(resize, STILL_RESIZE_MS)
  }
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(onResize) : null
  observer?.observe(host)

  const onThemeChanged = (): void => {
    palette = readCoveScenePalette(host)
    scheduler.invalidate({ immediate: true })
  }
  const onMotionChanged = (): void => scheduler.invalidate({ immediate: true })
  window.addEventListener('opencove-theme-changed', onThemeChanged)
  document.addEventListener('visibilitychange', syncVisibility)
  motion?.addEventListener('change', onMotionChanged)

  show()
  syncVisibility()

  return {
    setFocused(next) {
      focused = next
      last = null
      scheduler.setFocused(next)
    },
    setCovered(next) {
      covered = next
      syncVisibility()
    },
    dispose() {
      scheduler.dispose()
      observer?.disconnect()
      window.clearTimeout(resizeTimer ?? undefined)
      window.removeEventListener('opencove-theme-changed', onThemeChanged)
      document.removeEventListener('visibilitychange', syncVisibility)
      motion?.removeEventListener('change', onMotionChanged)
      gl?.dispose()
      live.remove()
      still.remove()
    },
  }
}
