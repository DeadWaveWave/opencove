import { composeCove, type CoveSubject } from './cove'
import type { CoveTheme } from './coveMoods'
import { printDots, type CoveSheet } from './covePress'

/**
 * Draws the pictures of agents at the size they have on screen. While the canvas zooms the page
 * only scales what is there; a picture is drawn again once its size has been quiet for a moment, a
 * few milliseconds per frame, the middle of the view first. Pictures away from the view wait until
 * they come near it.
 */
const QUIET_MS = 140
const FRAME_BUDGET_MS = 5
/** Pictures kept for cards that come back to a size or a state. */
const KEPT_PICTURES = 160
/** All in CSS px: how far outside the view a picture is near, so that panning finds it drawn. */
const NEAR = '240px'
/** The side of a dot, and the sides under which a picture is drawn as a stamp. */
const DOT_SIZE = 1
const STAMP_WIDTH = 64
const STAMP_HEIGHT = 40
/** The chip with the state in the top right corner of a card, and a little air below it. */
const CHIP_HEIGHT = 26

export interface PictureOrder extends CoveSubject {
  /** A chip lies over the top right corner, so the light stays below it. */
  underChip: boolean
}

interface Commission {
  order: PictureOrder
  /** Device px. */
  width: number
  height: number
  isNear: boolean
  drawnKey: string | null
}

const commissions = new Map<HTMLCanvasElement, Commission>()
/** To draw as soon as there is time, and to draw again when their size is quiet. */
const due = new Set<HTMLCanvasElement>()
const resized = new Set<HTMLCanvasElement>()
const kept = new Map<string, HTMLCanvasElement>()
let quietTimer: number | undefined
let frame: number | undefined
let sizes: ResizeObserver | null = null
let view: IntersectionObserver | null = null

/** CSS knows for which light the cards are made. */
function readTheme(): CoveTheme {
  const theme = getComputedStyle(document.documentElement).getPropertyValue('--cove-glance-picture')
  return theme.trim() === 'light' ? 'light' : 'dark'
}

function printPicture(subject: CoveSubject, theme: CoveTheme, sheet: CoveSheet): HTMLCanvasElement {
  const picture = document.createElement('canvas')
  picture.width = sheet.wide
  picture.height = sheet.high
  const dots = printDots(composeCove(subject, theme, sheet))
  picture.getContext('2d')?.putImageData(new ImageData(dots, sheet.wide), 0, 0)
  return picture
}

function keep(key: string, picture: HTMLCanvasElement): HTMLCanvasElement {
  kept.delete(key)
  kept.set(key, picture)
  for (const oldest of kept.keys()) {
    if (kept.size <= KEPT_PICTURES) {
      break
    }
    kept.delete(oldest)
  }
  return picture
}

/** Whether the canvas now shows what it should: `false` asks for a turn at drawing. */
function show(canvas: HTMLCanvasElement, theme: CoveTheme, mayDraw: boolean): boolean {
  const commission = commissions.get(canvas)
  if (!commission) {
    return true
  }
  const { order, width, height } = commission
  if (width < 1 || height < 1) {
    // Hidden, and what it shows then grows old.
    commission.drawnKey = null
    return true
  }
  if (!commission.isNear) {
    return true
  }
  const density = window.devicePixelRatio || 1
  const plain = width < STAMP_WIDTH * density || height < STAMP_HEIGHT * density
  // A dot takes whole device px, or some dots would come out wider than others.
  const grain = plain ? 1 : Math.max(1, Math.round(DOT_SIZE * density))
  const sheet = {
    wide: Math.ceil(width / grain),
    high: Math.ceil(height / grain),
    covered: plain || !order.underChip ? 0 : Math.ceil((CHIP_HEIGHT * density) / grain),
    plain,
  }
  const key = [order.seed, order.state, theme, ...Object.values(sheet)].join(' ')
  const drawnKey = `${width}x${height} ${key}`
  if (commission.drawnKey === drawnKey) {
    return true
  }
  const known = kept.get(key)
  if (!known && !mayDraw) {
    return false
  }
  const picture = keep(key, known ?? printPicture(order, theme, sheet))
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (context) {
    context.imageSmoothingEnabled = false
    context.drawImage(picture, 0, 0, sheet.wide * grain, sheet.high * grain)
  }
  commission.drawnKey = drawnKey
  return true
}

/** From the middle of the view, in views. */
function distanceToMiddle(canvas: HTMLCanvasElement): number {
  const box = canvas.getBoundingClientRect()
  const x = Math.abs(box.left + box.width / 2 - innerWidth / 2) / innerWidth
  const y = Math.abs(box.top + box.height / 2 - innerHeight / 2) / innerHeight
  return Math.max(x, y)
}

function drawDue(): void {
  frame = undefined
  const end = performance.now() + FRAME_BUDGET_MS
  const theme = readTheme()
  const order = [...due]
    .map(canvas => ({ canvas, distance: distanceToMiddle(canvas) }))
    .sort((a, b) => a.distance - b.distance)
  for (const { canvas } of order) {
    due.delete(canvas)
    show(canvas, theme, true)
    if (performance.now() > end) {
      break
    }
  }
  drawSoon()
}

function drawSoon(): void {
  if (due.size > 0) {
    frame ??= requestAnimationFrame(drawDue)
  }
}

/** Shows what is known already, and queues what has to be drawn. */
function request(canvases: Iterable<HTMLCanvasElement>): void {
  const theme = readTheme()
  for (const canvas of canvases) {
    if (!show(canvas, theme, false)) {
      due.add(canvas)
    }
  }
  drawSoon()
}

function handleQuiet(): void {
  const canvases = [...resized]
  resized.clear()
  request(canvases)
}

/** A length in device px: as the browser rounded it, where it tells and means the same screen. */
function toDevicePixels(length: number, rounded: number | undefined): number {
  const exact = length * (window.devicePixelRatio || 1)
  return rounded !== undefined && Math.abs(rounded - exact) < 1 ? rounded : Math.round(exact)
}

function handleSizes(entries: readonly ResizeObserverEntry[]): void {
  const blank: HTMLCanvasElement[] = []
  for (const { target, contentRect, devicePixelContentBoxSize } of entries) {
    const canvas = target as HTMLCanvasElement
    const commission = commissions.get(canvas)
    if (!commission) {
      continue
    }
    const rounded = devicePixelContentBoxSize?.[0]
    commission.width = toDevicePixels(contentRect.width, rounded?.inlineSize)
    commission.height = toDevicePixels(contentRect.height, rounded?.blockSize)
    const isHidden = commission.width < 1 || commission.height < 1
    if (commission.drawnKey === null || isHidden) {
      blank.push(canvas)
    } else {
      resized.add(canvas)
    }
  }
  if (blank.length > 0) {
    request(blank)
  }
  window.clearTimeout(quietTimer)
  quietTimer = window.setTimeout(handleQuiet, QUIET_MS)
}

function handleView(entries: readonly IntersectionObserverEntry[]): void {
  const arrived: HTMLCanvasElement[] = []
  for (const { target, isIntersecting } of entries) {
    const canvas = target as HTMLCanvasElement
    const commission = commissions.get(canvas)
    if (commission) {
      commission.isNear = isIntersecting
      if (isIntersecting) {
        arrived.push(canvas)
      }
    }
  }
  if (arrived.length > 0) {
    request(arrived)
  }
}

function handleTheme(): void {
  request(commissions.keys())
}

/** The browser took the memory of pictures back, and gives it back empty. */
function handleRestored(): void {
  kept.clear()
  commissions.forEach(commission => {
    commission.drawnKey = null
  })
  request(commissions.keys())
}

function observe(canvas: HTMLCanvasElement): void {
  if (!sizes) {
    sizes = new ResizeObserver(handleSizes)
    window.addEventListener('opencove-theme-changed', handleTheme)
  }
  if (!view && typeof IntersectionObserver === 'function') {
    // The canvas clips its content, which is what the second margin is about.
    const margins = { rootMargin: NEAR, scrollMargin: NEAR }
    view = new IntersectionObserver(handleView, margins)
  }
  // Where the browser knows this box, it also tells when only the density of the screen changes.
  const knowsPixels =
    'devicePixelContentBoxSize' in (globalThis.ResizeObserverEntry?.prototype ?? {})
  sizes.observe(canvas, { box: knowsPixels ? 'device-pixel-content-box' : 'content-box' })
  view?.observe(canvas)
  canvas.addEventListener('contextrestored', handleRestored)
}

/** Shows a picture in a canvas for as long as it is mounted, at whatever size the canvas has. */
export function paintPicture(canvas: HTMLCanvasElement, order: PictureOrder): void {
  // Without layout there is no size to draw at, and nobody to see it.
  if (typeof ResizeObserver === 'undefined') {
    return
  }
  const commission = commissions.get(canvas)
  if (commission) {
    commission.order = order
    request([canvas])
    return
  }
  const isNear = typeof IntersectionObserver !== 'function'
  commissions.set(canvas, { order, width: 0, height: 0, isNear, drawnKey: null })
  observe(canvas)
}

export function forgetPicture(canvas: HTMLCanvasElement): void {
  sizes?.unobserve(canvas)
  view?.unobserve(canvas)
  canvas.removeEventListener('contextrestored', handleRestored)
  commissions.delete(canvas)
  due.delete(canvas)
  resized.delete(canvas)
}
