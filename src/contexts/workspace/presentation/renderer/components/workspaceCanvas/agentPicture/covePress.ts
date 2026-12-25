// The press: a sheet of tones that the layers are laid on, and the print that turns it into dots.
import type { CoveMood } from './coveMoods'
import type { CovePlan } from './covePlan'

/** A closed line as x, y, x, y, … */
export type Outline = readonly number[]

/** The layers that the water mirrors. */
export const FAR = 1
export const NEAR = 2
/** Dots printed in the ink of the light, or of its glitter, whatever their tone. */
export const LIGHT = 1
export const GLINT = 2

export interface CoveSheet {
  /** The size in dots. */
  readonly wide: number
  readonly high: number
  /** Rows at the top that words cover, from `WORDS_FROM` of the width to the right edge. */
  readonly covered: number
  /** A stamp: too small for fine dots, so it gets few flat shapes. */
  readonly plain: boolean
}

const WORDS_FROM = 0.4

export interface Press extends CoveSheet {
  readonly plan: CovePlan
  readonly mood: CoveMood
  /** Dots in one unit of the plan: the height, unless the window is narrower than high. */
  readonly unit: number
  readonly middle: number
  readonly horizon: number
  readonly light: { readonly x: number; readonly y: number; readonly r: number } | null
  readonly tone: Float32Array
  readonly layer: Uint8Array
  readonly spot: Uint8Array
}

export function createPress(
  plan: CovePlan,
  mood: CoveMood,
  { wide, high, covered, plain }: CoveSheet,
): Press {
  const unit = Math.min(high, wide * 1.1)
  const horizon = Math.round(high * plan.horizon)
  const r = Math.max(plain ? 2 : 1.5, plan.lightSize * unit * (plain ? 1.25 : 1))
  // Whole dots make the disc even, and it always stands inside the window.
  const x = Math.round(Math.max(r + 1, Math.min(wide - r - 1, wide / 2 + plan.lightX * unit)))
  // The light sinks until the words are clear of it, at most until it is half set.
  const highest = x + r > wide * WORDS_FROM ? Math.min(horizon, Math.ceil(covered + r)) : 0
  const y = Math.max(highest, Math.round(horizon - plan.lightY * mood.height * unit))
  return {
    plan,
    mood,
    wide,
    high,
    covered,
    plain,
    unit,
    middle: wide / 2,
    horizon,
    light: mood.height > 0 ? { x, y, r } : null,
    tone: new Float32Array(wide * high),
    layer: new Uint8Array(wide * high),
    spot: new Uint8Array(wide * high),
  }
}

/** Calls `fill` for every run of dots inside the outlines; a second outline cuts a hole. */
export function cutShape(
  { wide, high }: Press,
  outlines: readonly Outline[],
  fill: (y: number, from: number, to: number) => void,
): void {
  let top = high
  let bottom = 0
  for (const outline of outlines) {
    for (let i = 1; i < outline.length; i += 2) {
      top = Math.min(top, outline[i]!)
      bottom = Math.max(bottom, outline[i]!)
    }
  }
  const hits: number[] = []
  for (let y = Math.max(0, Math.round(top)); y < Math.min(high, Math.round(bottom)); y += 1) {
    const at = y + 0.5
    hits.length = 0
    for (const outline of outlines) {
      let x0 = outline[outline.length - 2]!
      let y0 = outline[outline.length - 1]!
      for (let i = 0; i < outline.length; i += 2) {
        const x1 = outline[i]!
        const y1 = outline[i + 1]!
        if (y0 <= at !== y1 <= at) {
          hits.push(x0 + ((at - y0) / (y1 - y0)) * (x1 - x0))
        }
        x0 = x1
        y0 = y1
      }
    }
    hits.sort((a, b) => a - b)
    for (let i = 0; i + 1 < hits.length; i += 2) {
      const from = Math.round(hits[i]!)
      // A thin tip still takes one dot.
      const to = Math.max(Math.round(hits[i + 1]!), hits[i + 1]! - hits[i]! > 0.3 ? from + 1 : from)
      if (to > 0 && from < wide) {
        fill(y, from, to)
      }
    }
  }
}

const PATTERN = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(n => (n + 0.5) / 16)

/** The share of a step between two inks that is dithered; the rest stays flat, as in a woodcut. */
const BLEND = 0.7

/** The pixels (RGBA) of a finished sheet. */
export function printDots({
  mood,
  plain,
  tone,
  spot,
  wide,
  high,
}: Press): Uint8ClampedArray<ArrayBuffer> {
  const dots = new Uint32Array(wide * high)
  const last = mood.inks.length - 1
  for (let y = 0, i = 0; y < high; y += 1) {
    for (let x = 0; x < wide; x += 1, i += 1) {
      if (spot[i]) {
        dots[i] = spot[i] === LIGHT ? mood.light : mood.glint
        continue
      }
      const at = Math.max(0, Math.min(last, tone[i]!))
      const step = Math.floor(at)
      const share = (at - step - 0.5) / BLEND + 0.5
      const isLighter = share > (plain ? 0.5 : PATTERN[(y & 3) * 4 + (x & 3)]!)
      dots[i] = mood.inks[isLighter ? step + 1 : step]!
    }
  }
  return new Uint8ClampedArray(dots.buffer)
}
