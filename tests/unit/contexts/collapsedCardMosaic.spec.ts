import { describe, expect, it } from 'vitest'
import {
  CARD_HEIGHT,
  CARD_MOTION_STEPS,
  CARD_WIDTH,
  GLYPH_CELL,
  buildCardPile,
  motionFrame,
  motionPhaseOfStep,
  motionStepAt,
  resolvePileMood,
  type PileCell,
} from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/collapse/card/cardMosaic'

const plain = resolvePileMood({ quiet: false, task: false, failed: false })
const ids = Array.from({ length: 200 }, (_, index) => `node-${index}`)
const ring = (cell: PileCell) => Math.max(Math.abs(cell.col - 1), Math.abs(cell.row - 1))
const share = (cells: PileCell[], test: (cell: PileCell) => boolean) => {
  const scope = cells.filter(test)
  return scope.filter(cell => cell.level >= 0).length / scope.length
}

describe('collapsed card pile', () => {
  it('is the same pile for the same node and a different one for another', () => {
    expect(buildCardPile('agent-1', plain)).toEqual(buildCardPile('agent-1', plain))
    expect(buildCardPile('agent-1', plain)).not.toEqual(buildCardPile('agent-2', plain))
  })

  it('stays inside the card and leaves the glyph cell clear', () => {
    for (const cell of buildCardPile('bounds', plain)) {
      expect(cell.x + cell.w).toBeLessThanOrEqual(CARD_WIDTH)
      expect(cell.y + cell.h).toBeLessThanOrEqual(CARD_HEIGHT)
      expect(ring(cell)).toBeGreaterThan(1)
      expect(
        cell.x >= GLYPH_CELL.x &&
          cell.x < GLYPH_CELL.x + 24 &&
          cell.y >= GLYPH_CELL.y &&
          cell.y < GLYPH_CELL.y + 24,
      ).toBe(false)
    }
  })

  it('holds the glyph in its pile: the first ring about 70% full, the next two at least half', () => {
    const cells = ids.flatMap(id => buildCardPile(id, plain))
    expect(share(cells, cell => ring(cell) === 2)).toBeGreaterThan(0.62)
    expect(share(cells, cell => ring(cell) === 2)).toBeLessThan(0.78)
    expect(share(cells, cell => ring(cell) === 3)).toBeGreaterThan(0.5)
    expect(share(cells, cell => ring(cell) === 4)).toBeGreaterThan(0.38)
  })

  it('is densest at the right edge and thins out toward the text', () => {
    const cells = ids.flatMap(id => buildCardPile(id, plain))
    const right = share(cells, cell => cell.x >= 160 && ring(cell) > 4)
    const middle = share(cells, cell => cell.x >= 100 && cell.x < 160)
    const left = share(cells, cell => cell.x < 100)
    expect(right).toBeGreaterThan(middle)
    expect(middle).toBeGreaterThan(left)
    expect(left).toBeLessThan(0.1)
  })

  it('gives every kind the same pile, tasks a little less, and a todo a quieter, lower one', () => {
    const count = (mood: ReturnType<typeof resolvePileMood>) =>
      ids.reduce(
        (sum, id) => sum + buildCardPile(id, mood).filter(cell => cell.level >= 0).length,
        0,
      )
    const task = resolvePileMood({ quiet: false, task: true, failed: false })
    const todo = resolvePileMood({ quiet: true, task: true, failed: false })
    expect(count(task)).toBeLessThan(count(plain))
    expect(count(task)).toBeGreaterThan(count(plain) * 0.8)
    const todoCells = ids.flatMap(id => buildCardPile(id, todo)).filter(cell => cell.level >= 0)
    expect(Math.max(...todoCells.map(cell => cell.level))).toBeLessThanOrEqual(2)
    const busiest = buildCardPile('x', task).find(cell => cell.x > 200)!
    expect(buildCardPile('x', todo).find(cell => cell.x > 200)!.opacity).toBeCloseTo(
      busiest.opacity * 0.7,
      2,
    )
  })

  it('keeps solid blocks rare away from the glyph', () => {
    let places = 0
    let blocks = 0
    for (const id of ids) {
      const cells = buildCardPile(id, plain)
      const set = new Set(
        cells.filter(cell => cell.level >= 0).map(cell => `${cell.col},${cell.row}`),
      )
      for (const cell of cells) {
        if (ring(cell) <= 4) {
          continue
        }
        places += 1
        if ([0, 1].every(dx => [0, 1].every(dy => set.has(`${cell.col + dx},${cell.row + dy}`)))) {
          blocks += 1
        }
      }
    }
    // Dust, not tiles: few 2×2 blocks of set grains outside the glyph's own pile.
    expect(blocks / places).toBeLessThan(0.03)
  })
})

describe('collapsed card motion', () => {
  const cells = buildCardPile('motion', plain)

  it('draws the same grains for the same step', () => {
    for (const motion of ['think', 'sweep', 'stream', 'beat'] as const) {
      const u = motionPhaseOfStep(7)
      expect(motionFrame(cells, motion, u)).toEqual(motionFrame(cells, motion, u))
    }
  })

  it('moves: each running motion lights different grains over a loop', () => {
    for (const motion of ['think', 'sweep', 'stream', 'beat'] as const) {
      const frames = new Set(
        Array.from({ length: CARD_MOTION_STEPS }, (_, step) =>
          motionFrame(cells, motion, motionPhaseOfStep(step))
            .map(grain => `${grain.cell.col},${grain.cell.row},${grain.level}`)
            .join(' '),
        ),
      )
      expect(frames.size).toBeGreaterThan(4)
    }
  })

  it('keeps each motion to its own rule', () => {
    // The comet orbits two steps out from the glyph.
    for (const step of [0, 9, 20]) {
      for (const grain of motionFrame(cells, 'think', motionPhaseOfStep(step))) {
        expect(ring(grain.cell)).toBe(2)
      }
    }
    // A band only brightens grains that are there.
    for (const grain of motionFrame(cells, 'sweep', motionPhaseOfStep(3))) {
      expect(grain.cell.level).toBeGreaterThanOrEqual(0)
      expect(grain.level).toBeGreaterThan(grain.cell.level)
    }
    // A heartbeat lights only grains, and only in its first half second.
    expect(motionFrame(cells, 'beat', 0.9)).toEqual([])
    for (const grain of motionFrame(cells, 'beat', 0.05)) {
      expect(grain.cell.level).toBeGreaterThanOrEqual(0)
    }
  })

  it('changes frames only at step boundaries of the 2.4 s loop', () => {
    expect(motionStepAt(0)).toBe(0)
    expect(motionStepAt(2399)).toBe(CARD_MOTION_STEPS - 1)
    expect(motionStepAt(2400)).toBe(0)
    expect(motionStepAt(30)).toBe(motionStepAt(60))
  })
})
