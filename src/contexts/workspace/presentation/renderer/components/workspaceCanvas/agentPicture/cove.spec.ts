import { describe, expect, it } from 'vitest'
import { composeCove } from './cove'
import { coveMood, type CoveState } from './coveMoods'
import { planCove } from './covePlan'
import { createPress, LIGHT, printDots } from './covePress'

const STATES: CoveState[] = ['working', 'waiting', 'finished', 'failed', 'idle']
const ids = Array.from({ length: 200 }, (_, index) => `agent-${index}`)
const landmarks = ids.map(id => planCove(id).landmark)
/** Two agents for every kind of place there is among them. */
const examples = ids.filter(
  (_, index) => landmarks.slice(0, index).filter(kind => kind === landmarks[index]).length < 2,
)
const card = { wide: 205, high: 104, covered: 26, plain: false }
const smallCard = { wide: 117, high: 62, covered: 26, plain: false }
const stamp = { wide: 40, high: 28, covered: 0, plain: true }

const print = (seed: string, state: CoveState, sheet = card): Uint8ClampedArray =>
  printDots(composeCove({ seed, state }, 'dark', sheet))

/** The share of dots that two sheets of one size do not have in common. */
function difference(a: ArrayLike<number>, b: ArrayLike<number>): number {
  return Array.from(a).filter((dot, index) => dot !== b[index]).length / a.length
}

describe('The cove of an agent', () => {
  it('is the same place every time', () => {
    for (const id of ids.slice(0, 20)) {
      expect(planCove(id)).toEqual(planCove(id))
      expect(print(id, 'working')).toEqual(print(id, 'working'))
    }
  })

  it('gives neighbouring ids clearly different places', () => {
    const kinds = new Map<unknown, number>()
    landmarks.forEach(kind => kinds.set(kind, (kinds.get(kind) ?? 0) + 1))
    expect(kinds.size).toBeGreaterThan(20)
    expect(Math.max(...kinds.values())).toBeLessThan(ids.length * 0.12)

    const stamps = ids.map(id => composeCove({ seed: id, state: 'waiting' }, 'dark', stamp))
    const shapes = stamps.map(({ layer }) => layer)
    const steps = shapes.slice(1).map((shape, index) => difference(shape, shapes[index]!))
    expect(Math.min(...steps)).toBeGreaterThan(0.04)
    expect(steps.reduce((sum, step) => sum + step) / steps.length).toBeGreaterThan(0.15)
  })

  it('changes only its light with the state', () => {
    for (const id of ids.slice(0, 40)) {
      const [night, ...others] = STATES.map(state => composeCove({ seed: id, state }, 'dark', card))
      for (const other of others) {
        expect(other.layer).toEqual(night!.layer)
        expect(other.light?.x ?? night!.light!.x).toBe(night!.light!.x)
      }
      expect(others.at(-1)!.light).toBeNull()
    }
  })

  it('never hides the whole light behind the land', () => {
    const shares = [card, smallCard, stamp].flatMap(sheet =>
      examples.flatMap(id =>
        STATES.slice(0, 4).map(state => {
          const { spot, light } = composeCove({ seed: id, state }, 'dark', sheet)
          return spot.filter(dot => dot === LIGHT).length / (Math.PI * light!.r ** 2)
        }),
      ),
    )
    expect(Math.min(...shares)).toBeGreaterThan(0.15)
  })

  it('lowers its light under the words on a small card and leaves a large picture alone', () => {
    const large = { wide: 270, high: 138, covered: 26, plain: false }
    for (const id of examples) {
      for (const state of STATES.slice(0, 4)) {
        const [small, bare] = [smallCard, { ...smallCard, covered: 0 }].map(sheet =>
          composeCove({ seed: id, state }, 'dark', sheet),
        )
        const isUnderWords = small!.spot.some(
          (dot, at) => dot === LIGHT && at < 26 * 117 && at % 117 >= 0.4 * 117,
        )
        expect(isUnderWords).toBe(false)
        expect(small!.light!.x).toBe(bare!.light!.x)
      }
      const plan = planCove(id)
      const mood = coveMood('working', 'dark')
      expect(createPress(plan, mood, large).light).toEqual(
        createPress(plan, mood, { ...large, covered: 0 }).light,
      )
    }
  })

  it('can be drawn at any size', () => {
    for (const [wide, high] of [
      [8, 6],
      [1, 1],
      [22, 16],
      [27, 46],
      [90, 300],
      [300, 90],
      [400, 200],
    ] as const) {
      for (const id of ids.slice(0, 30)) {
        for (const plain of [true, false]) {
          const dots = print(id, 'failed', { wide, high, covered: 26, plain })
          expect(dots).toHaveLength(wide * high * 4)
          expect(dots.filter((_, index) => index % 4 === 3).every(alpha => alpha === 255)).toBe(
            true,
          )
        }
      }
    }
  })
})
