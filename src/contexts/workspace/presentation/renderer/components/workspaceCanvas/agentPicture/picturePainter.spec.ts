import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Painter = typeof import('./picturePainter')
type Box = { width: number; height: number; left?: number }

const FRAME_MS = 16

/** The browser's side of the painter: sizes, places and frames that the test hands out. */
describe('picturePainter', () => {
  let painter: Painter
  let tellSizes: (entries: { target: Element; contentRect: Box }[]) => void
  let tellView: (entries: { target: Element; isIntersecting: boolean }[]) => void
  let drawn: HTMLCanvasElement[]

  beforeEach(async () => {
    vi.useFakeTimers()
    vi.resetModules()
    drawn = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn()
        unobserve = vi.fn()
        constructor(callback: never) {
          tellSizes = callback
        }
      },
    )
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe = vi.fn()
        unobserve = vi.fn()
        constructor(callback: never) {
          tellView = callback
        }
      },
    )
    vi.stubGlobal(
      'ImageData',
      class {
        constructor(readonly data: Uint8ClampedArray) {}
      },
    )
    vi.stubGlobal('requestAnimationFrame', (draw: () => void) => setTimeout(draw, FRAME_MS))
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      return { putImageData: vi.fn(), drawImage: () => drawn.push(this) } as never
    } as never)
    painter = await import('./picturePainter')
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const picture = { seed: 'agent', state: 'working', underChip: true } as const

  function mount(seed: string, box: Box = { width: 200, height: 100 }): HTMLCanvasElement {
    const canvas = document.createElement('canvas')
    painter.paintPicture(canvas, { ...picture, seed })
    resize([canvas], box)
    tellView([{ target: canvas, isIntersecting: true }])
    return canvas
  }

  function resize(canvases: readonly HTMLCanvasElement[], box: Box): void {
    tellSizes(canvases.map(target => ({ target, contentRect: box })))
  }

  /** A zoom: the size changes with every frame. */
  function zoom(canvases: readonly HTMLCanvasElement[], frames: number): void {
    for (let step = 1; step <= frames; step += 1) {
      resize(canvases, { width: 200 - step, height: 100 - step })
      vi.advanceTimersByTime(FRAME_MS)
    }
  }

  function takeDrawn(): HTMLCanvasElement[] {
    return drawn.splice(0)
  }

  it('draws a picture once, and again only when its size is quiet', () => {
    const canvas = mount('a')
    vi.advanceTimersByTime(FRAME_MS)
    expect(takeDrawn()).toEqual([canvas])
    zoom([canvas], 20)
    expect(takeDrawn()).toEqual([])
    vi.advanceTimersByTime(400)
    expect(takeDrawn()).toEqual([canvas])
    expect([canvas.width, canvas.height]).toEqual([180, 80])
  })

  it('draws one agent that changes in a zoom, and leaves the others to its end', () => {
    const canvases = ['a', 'b', 'c', 'd'].map(seed => mount(seed))
    vi.advanceTimersByTime(400)
    takeDrawn()
    zoom(canvases, 3)
    painter.paintPicture(canvases[1]!, { ...picture, seed: 'b', state: 'waiting' })
    zoom(canvases, 5)
    expect(new Set(takeDrawn())).toEqual(new Set([canvases[1]]))
    vi.advanceTimersByTime(400)
    expect(new Set(takeDrawn())).toEqual(new Set(canvases))
  })

  it('draws a picture away from the view when it comes near', () => {
    const near = mount('a')
    const far = mount('b')
    tellView([{ target: far, isIntersecting: false }])
    vi.advanceTimersByTime(400)
    expect(takeDrawn()).toEqual([near])
    tellView([{ target: far, isIntersecting: true }])
    vi.advanceTimersByTime(FRAME_MS)
    expect(takeDrawn()).toEqual([far])
  })

  it('shows nothing old when a hidden picture comes back in the middle of a zoom', () => {
    const canvas = mount('a')
    vi.advanceTimersByTime(400)
    takeDrawn()
    resize([canvas], { width: 0, height: 0 })
    painter.paintPicture(canvas, { ...picture, seed: 'a', state: 'waiting' })
    vi.advanceTimersByTime(FRAME_MS)
    expect(takeDrawn()).toEqual([])
    zoom([canvas], 2)
    expect(takeDrawn()).toEqual([canvas])
  })

  it('draws the middle of the view first', () => {
    const places = [900, 480, 40]
    const canvases = places.map((left, index) => {
      const canvas = mount(`agent-${index}`)
      const box = { left, top: 300, width: 64, height: 64 }
      vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(box as DOMRect)
      return canvas
    })
    vi.advanceTimersByTime(400)
    expect(innerWidth).toBe(1024)
    expect(takeDrawn()).toEqual([canvases[1], canvases[0], canvases[2]])
  })

  it('draws everything again when the browser took the memory of its canvases', () => {
    const canvases = ['a', 'b'].map(seed => mount(seed))
    vi.advanceTimersByTime(400)
    takeDrawn()
    canvases[0]!.dispatchEvent(new Event('contextrestored'))
    vi.advanceTimersByTime(400)
    expect(new Set(takeDrawn())).toEqual(new Set(canvases))
  })

  it('forgets a picture that is gone', () => {
    const canvas = mount('a')
    painter.forgetPicture(canvas)
    vi.advanceTimersByTime(400)
    expect(takeDrawn()).toEqual([])
  })
})
