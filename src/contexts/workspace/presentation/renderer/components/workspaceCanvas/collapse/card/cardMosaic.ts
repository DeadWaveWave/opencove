/**
 * The collapsed card's pixel pile: a crop of the pixel wall gathered at the card's right end,
 * around the glyph cell, thinning out toward the text. Deterministic per seed (the node id), so a
 * card always shows the same pile and two cards never look stamped.
 *
 * Geometry: wall cells are 24px, each split 3×3 into 8px grains (gaps 1px inside a wall cell,
 * 2px between them). The glyph cell is exactly one wall cell, 12px from the right edge and
 * vertically centred. Grain columns and rows count in 8px steps from the glyph cell's top-left.
 */
import type { CardMotion } from './cardContent'

export const CARD_WIDTH = 252
export const CARD_HEIGHT = 80
export const GLYPH_CELL = { x: 216, y: 28, size: 24 } as const
/** One loop for every running motion, so cards that move stay in step. */
export const CARD_MOTION_LOOP_MS = 2400
/** Motions move in whole grain steps; a loop has this many. */
export const CARD_MOTION_STEPS = 36

const SUB = [
  [0, 7],
  [8, 7],
  [16, 6],
] as const
const REACH = 180
const PEAK = 0.85
const SLOPE = 1.6

export interface PileMood {
  /** Share of the full pile; tasks are a little sparser so their glyph states stay readable. */
  density: number
  /** Highest level a grain may reach (of 0–5); a todo task stays lower. */
  top: number
  /** Todo: every grain at 70% opacity. */
  quiet: boolean
  /** Failed: a few grains flare to level 4, like a crack. */
  broken: boolean
}

export interface PileCell {
  x: number
  y: number
  w: number
  h: number
  /** Grain column and row from the glyph cell's top-left, in 8px steps. */
  col: number
  row: number
  /** Ramp level 0–5, or -1 for an empty place (motion may light it). */
  level: number
  opacity: number
  /** Highest level a grain may take at this x (lower toward the text). */
  cap: number
  /** 0–1: how deep into the pile this place is. */
  fall: number
}

export function resolvePileMood({
  quiet,
  task,
  failed,
}: {
  quiet: boolean
  task: boolean
  failed: boolean
}): PileMood {
  return { density: task ? 0.84 : 1, top: quiet ? 2 : 3, quiet, broken: failed }
}

function seededRandom(seed: string): () => number {
  let h = 2166136261
  for (const char of seed) {
    h = Math.imul(h ^ char.charCodeAt(0), 16777619)
  }
  return () => {
    h += 0x6d2b79f5
    let t = h
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** Chebyshev ring around the glyph cell (grains 0–2 are the cell itself, ring ≤ 1). */
const ringOf = (col: number, row: number): number => Math.max(Math.abs(col - 1), Math.abs(row - 1))

export function buildCardPile(seed: string, mood: PileMood): PileCell[] {
  const rand = seededRandom(seed)
  const cells: PileCell[] = []
  const filled = new Set<string>()
  // How strongly a grain may show at its x: one smooth ramp into the text, never a step.
  const fade = (cx: number) => 0.28 + 0.72 * smooth(60, 232, cx)
  const capAt = (cx: number) => 1 + Math.round(smooth(96, 220, cx) * (mood.top - 1))
  for (let bx = -8; bx <= 1; bx++) {
    for (let by = -2; by <= 2; by++) {
      if (bx === 0 && by === 0) {
        continue // the glyph's own wall cell
      }
      // Each wall cell piles up or thins out as a whole, so the dust clumps.
      const clump = rand()
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
          const gx = GLYPH_CELL.x + bx * 24 + SUB[i]![0]
          const gy = GLYPH_CELL.y + by * 24 + SUB[j]![0]
          if (
            gx >= CARD_WIDTH ||
            gy >= CARD_HEIGHT ||
            gx + SUB[i]![1] <= 0 ||
            gy + SUB[j]![1] <= 0
          ) {
            continue
          }
          // Grains at the card's edge are cut by it, as if the card were a window onto the wall.
          const x = Math.max(0, gx)
          const y = Math.max(0, gy)
          const w = Math.min(CARD_WIDTH, gx + SUB[i]![1]) - x
          const h = Math.min(CARD_HEIGHT, gy + SUB[j]![1]) - y
          const cx = x + w / 2
          // A ragged frontier: each clump reaches a little further or stops a little short.
          const fall = 1 - smooth(4, REACH, CARD_WIDTH - cx + (clump - 0.5) * 36)
          // Densest only at the right edge, one slope into a long thinning tail.
          let p = PEAK * Math.pow(fall, SLOPE) * Math.min(1, mood.density)
          const col = (gx - GLYPH_CELL.x) / 8
          const row = (gy - GLYPH_CELL.y) / 8
          // The glyph sits in its pile, never in a hole: the first ring is this full, the next
          // two mostly full, then the slope takes over.
          const ring = ringOf(col, row)
          const hug = ring === 2 ? 0.7 : ring === 3 ? 0.55 : ring === 4 ? 0.4 : 0
          p = ring === 2 ? hug : Math.max(p, hug)
          let t = rand() * 0.82 + clump * 0.18
          if (ring <= 3) {
            t = rand()
          }
          // No solid slabs: where the left, upper and upper-left grains are set, this one mostly
          // stays out.
          if (
            !hug &&
            filled.has(`${col - 1},${row}`) &&
            filled.has(`${col},${row - 1}`) &&
            filled.has(`${col - 1},${row - 1}`) &&
            rand() < 0.6
          ) {
            t = 2
          }
          const tone = rand()
          rand() // reserved: keeps the sequence of the settled design (twinkle roll and phase)
          rand()
          const opacity = Math.round(fade(cx) * (mood.quiet ? 0.7 : 1) * 100) / 100
          const cap = capAt(cx)
          let level = Math.round(fall * mood.top * 0.9 + (tone - 0.5) * 2.2)
          if (tone > 0.94 && fall > 0.45) {
            level = mood.top
          }
          if (mood.broken && tone > 0.86) {
            level = 4
          }
          level = Math.max(0, Math.min(cap, level))
          const set = p > t
          if (set) {
            filled.add(`${col},${row}`)
          }
          cells.push({ x, y, w, h, col, row, level: set ? level : -1, opacity, cap, fall })
        }
      }
    }
  }
  return cells
}

// The ring two steps out from the glyph, clockwise from the top-left: the comet's orbit.
const ORBIT: readonly (readonly [number, number])[] = (() => {
  const path: [number, number][] = []
  for (let c = -1; c <= 3; c++) {
    path.push([c, -1])
  }
  for (let r = 0; r <= 3; r++) {
    path.push([3, r])
  }
  for (let c = 2; c >= -1; c--) {
    path.push([c, 3])
  }
  for (let r = 2; r >= 0; r--) {
    path.push([-1, r])
  }
  return path
})()
const TRAIL = [3, 2, 2, 1, 1]
const wave = (s: number): number => (s > 0.72 ? 2 : s > 0.25 ? 1 : 0)
const FALLING = [
  [3, 0, 1],
  [-2, 0.4, 1.5],
  [-6, 0.7, 1],
  [-9, 0.2, 1.5],
] as const

/**
 * How much a running motion lifts the grain at (col, row) at loop phase u (0–1): 0 leaves it, 1–3
 * lift it, higher is brighter.
 */
export function motionBoost(motion: CardMotion, col: number, row: number, u: number): number {
  switch (motion) {
    case 'think': {
      // A comet with a tail orbits the glyph twice a loop.
      const head = Math.floor(u * 2 * ORBIT.length)
      for (let k = 0; k < TRAIL.length; k++) {
        const p = ORBIT[(((head - k) % ORBIT.length) + ORBIT.length) % ORBIT.length]!
        if (p[0] === col && p[1] === row) {
          return TRAIL[k]!
        }
      }
      return 0
    }
    case 'sweep':
      // A band of light flows through the pile toward the glyph.
      return wave(Math.cos(2 * Math.PI * (u * 2 - col / 9 - row / 30)))
    case 'stream': {
      // Comets fall from the top in four columns, like output appended line by line.
      for (const [lane, phase, speed] of FALLING) {
        if (col !== lane) {
          continue
        }
        const head = -4 + Math.floor(((u * speed + phase) % 1) * 12)
        const k = head - row
        if (k >= 0 && k < 4) {
          return [3, 2, 1, 1][k]!
        }
      }
      return 0
    }
    case 'beat': {
      // Two beats: a ring bursts out of the glyph, then again.
      const ring = ringOf(col, row)
      for (const start of [0, 0.2]) {
        const d = u >= start && u < start + 0.14 ? Math.floor(((u - start) / 0.14) * 5) + 1 : -9
        if (ring === d) {
          return 3
        }
        if (ring === d - 1) {
          return 1
        }
      }
      return 0
    }
  }
}

export interface MotionGrain {
  cell: PileCell
  level: number
  opacity: number
}

/**
 * The grains a motion lights at phase u, drawn over the still pile. A band only brightens grains
 * that are there; a comet also lights empty places near the pile; a heartbeat lights only grains.
 */
export function motionFrame(
  cells: readonly PileCell[],
  motion: CardMotion,
  u: number,
): MotionGrain[] {
  const grains: MotionGrain[] = []
  for (const cell of cells) {
    const boost = motionBoost(motion, cell.col, cell.row, u)
    if (boost <= 0) {
      continue
    }
    if (motion === 'sweep') {
      if (cell.level >= 0) {
        grains.push({
          cell,
          level: Math.min(5, cell.level + boost, cell.cap + 1),
          opacity: Math.min(1, cell.opacity + 0.12 * boost),
        })
      }
      continue
    }
    if (cell.level < 0 && (motion === 'beat' || cell.fall < 0.15)) {
      continue
    }
    // A travelling grain is a light of its own: head near the top level, the tail stepping down,
    // dimmer under the text.
    grains.push({
      cell,
      level: Math.max(cell.level, Math.min([0, 3, 4, 5][boost] ?? 5, cell.cap + 2)),
      opacity: Math.min(1, Math.max(cell.opacity, 0.3) + 0.22 * boost),
    })
  }
  return grains
}

/** Which step of the loop `now` falls in; a motion frame only changes when this does. */
/** The step of a loop of `loopMs` (the theme's working duration; 2.4 s by default) at `now`. */
export function motionStepAt(now: number, loopMs = CARD_MOTION_LOOP_MS): number {
  return Math.floor((now % loopMs) / (loopMs / CARD_MOTION_STEPS))
}

export function motionPhaseOfStep(step: number): number {
  return (step + 0.5) / CARD_MOTION_STEPS
}
