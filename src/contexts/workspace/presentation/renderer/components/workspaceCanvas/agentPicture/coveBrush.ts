// The hand that draws land and what stands on it. Everything has units of its own: 1 is the height
// of the picture, y grows upwards from the foot of the thing, and x towards the nearer side.
import { cutShape, GLINT, NEAR, type Outline, type Press } from './covePress'

interface Look {
  /** Lighter than the land, in tones. */
  lift?: number
  /** How round it is: the side towards the light is lit. */
  round?: number
  /** A window or a lamp. */
  lamp?: boolean
}

interface Spot {
  readonly x: number
  readonly foot: number
  readonly unit: number
  readonly flip: number
  readonly random: () => number
  /** The tone to start from. */
  readonly tone: number
  /** Right in front of us there is no mist. */
  readonly clear?: boolean
}

export type Brush = ReturnType<typeof createBrush>

export function createBrush(press: Press, spot: Spot) {
  const { mood, plain, wide, high } = press
  const { x: left, foot, unit, flip, random, tone: land, clear = false } = spot
  const sunny = mood.sunny - mood.land
  const isLitOnRight = (press.light?.x ?? press.middle) > left

  const ink = (y: number, from: number, to: number, look: Look): void => {
    const { lift = 0, round = 0, lamp = false } = look
    const mist = clear || plain ? 0 : Math.max(0, 1 - (foot - y) / (0.16 * unit)) * 0.34
    for (let x = Math.max(0, from); x < Math.min(wide, to); x += 1) {
      const across = (x + 0.5 - from) / (to - from)
      const lit = Math.max(0, ((isLitOnRight ? across : 1 - across) - 0.42) / 0.58)
      const tone = land + lift + (plain ? 0 : sunny * round * lit * lit * (3 - 2 * lit))
      const i = y * wide + x
      press.tone[i] = tone + (mood.skyLow - tone) * mist
      press.layer[i] = NEAR
      press.spot[i] = lamp ? GLINT : 0
    }
  }

  const shape = (outline: Outline, look: Look = {}, ...holes: Outline[]): void => {
    const placed = [outline, ...holes].map(line => place(line, left, foot, unit * flip, -unit))
    cutShape(press, placed, (y, from, to) => ink(y, from, to, look))
  }

  const bar = (x: number, y: number, width: number, height: number, look: Look = {}): void => {
    const from = Math.round(left + (flip > 0 ? x : -x - width) * unit)
    const to = from + Math.max(1, Math.round(width * unit))
    const top = Math.round(foot - (y + height) * unit)
    const bottom = Math.max(top + 1, Math.round(foot - y * unit))
    for (let row = Math.max(0, top); row < Math.min(high, bottom); row += 1) {
      ink(row, from, to, look)
    }
  }

  return {
    plain,
    /** The size of a dot, for what must stay apart. */
    dot: 1 / unit,
    /** The light comes from the middle of the picture, not from behind the thing. */
    isLitInside: isLitOnRight === flip < 0,
    /** How much lighter the haze is than the land. */
    haze: mood.skyLow - land,
    shape,
    bar,
    between: (from: number, to: number): number => from + random() * (to - from),
    chance: (share: number): boolean => random() < share,
    line(x0: number, y0: number, x1: number, y1: number, width: number, look: Look = {}): void {
      // What is much thinner than a dot only makes a stamp noisy.
      if (plain && width * unit < 0.3) {
        return
      }
      const [fromX, fromY] = [left + x0 * unit * flip, foot - y0 * unit]
      const [dx, dy] = [(x1 - x0) * unit * flip, (y0 - y1) * unit]
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))))
      const thick = Math.max(1, Math.round(width * unit))
      const isSteep = Math.abs(dy) > Math.abs(dx)
      for (let k = 0; k <= steps; k += 1) {
        const x = Math.round(fromX + (dx * k) / steps - (isSteep ? thick : 1) / 2)
        const y = Math.round(fromY + (dy * k) / steps - (isSteep ? 1 : thick) / 2)
        for (let row = Math.max(0, y); row < Math.min(high, y + (isSteep ? 1 : thick)); row += 1) {
          ink(row, x, x + (isSteep ? thick : 1), look)
        }
      }
    },
    oval(x: number, y: number, rx: number, ry: number, look: Look = {}): void {
      shape(place(arc(0, 0, 1, 0, 2 * Math.PI, 24), x, y, rx, ry), look)
    },
    /** Land with broken edges. */
    rock(outline: Outline, look: Look = { round: 0.8 }, ...holes: Outline[]): void {
      shape(rough(outline, 0.012, random), look, ...holes)
    },
    house(x: number, y: number, width: number, height: number): void {
      bar(x, y, width, height, { round: 1.1, lift: 0.5 })
      const top = y + height
      shape([x - 0.012, top, x + width / 2, top + width * 0.5, x + width + 0.012, top])
    },
  }
}

/** An outline moved to x, y and stretched. */
export function place(
  outline: Outline,
  x: number,
  y: number,
  width: number,
  height = width,
): number[] {
  return outline.map((value, i) => (i % 2 ? y + value * height : x + value * width))
}

export function arc(
  x: number,
  y: number,
  r: number,
  from: number,
  to: number,
  steps = 16,
): number[] {
  return Array.from({ length: steps + 1 }, (_, k) => from + ((to - from) * k) / steps).flatMap(
    angle => [x + Math.cos(angle) * r, y + Math.sin(angle) * r],
  )
}

/** Breaks the straight edges of an outline into small ones. */
function rough(outline: Outline, amount: number, random: () => number): number[] {
  const out: number[] = []
  for (let i = 0; i < outline.length; i += 2) {
    const [x = 0, y = 0, nextX, nextY] = outline.slice(i, i + 4)
    out.push(x, y)
    if (nextX !== undefined && nextY !== undefined) {
      for (const t of [1 / 3, 2 / 3]) {
        out.push(x + (nextX - x) * t + (random() - 0.5) * amount * 2)
        out.push(y + (nextY - y) * t + (random() - 0.5) * amount)
      }
    }
  }
  return out
}

/** A soft line through all points. */
export function smooth(outline: Outline, steps = 5): number[] {
  const last = outline.length / 2 - 1
  const out: number[] = []
  for (let i = 0; i < last * steps; i += 1) {
    const from = Math.floor(i / steps)
    const t = i / steps - from
    for (const axis of [0, 1]) {
      const at = (n: number): number => outline[Math.max(0, Math.min(last, from + n)) * 2 + axis]!
      const [a, b, c, d] = [at(-1), at(0), at(1), at(2)]
      const bend = 2 * a - 5 * b + 4 * c - d + (3 * b - a - 3 * c + d) * t
      out.push(b + ((c - a) * t + bend * t * t) / 2)
    }
  }
  out.push(outline[last * 2]!, outline[last * 2 + 1]!)
  return out
}
