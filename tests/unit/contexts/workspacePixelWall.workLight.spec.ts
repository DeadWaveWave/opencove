import { describe, expect, it } from 'vitest'
import {
  resolveWorkLight,
  resolveWorkLightState,
  WORK_LIGHT_BURST_MS,
  WORK_LIGHT_DONE_MS,
  WORK_LIGHT_FLASH_MS,
} from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/pixelWall/workLight'

const at = (
  state: Parameters<typeof resolveWorkLight>[0]['state'],
  now: number | null,
  extra = {},
) => resolveWorkLight({ state, now, outputAt: null, flashAt: null, ...extra })

describe('work light', () => {
  it('maps agent status to a light state, with non-agent windows idle', () => {
    expect(resolveWorkLightState(false, null)).toBe('idle')
    expect(resolveWorkLightState(true, 'running')).toBe('working')
    expect(resolveWorkLightState(true, 'restoring')).toBe('working')
    expect(resolveWorkLightState(true, 'waiting')).toBe('waiting')
    expect(resolveWorkLightState(true, 'failed')).toBe('failed')
    for (const status of ['standby', 'exited', 'stopped', null] as const) {
      expect(resolveWorkLightState(true, status)).toBe('standby')
    }
  })

  it('lights only what is going on: work, a question for you, a failure', () => {
    expect(at('idle', 1000).intensity).toBe(0)
    expect(at('standby', 1000).intensity).toBe(0)
    for (const state of ['working', 'waiting', 'failed'] as const) {
      expect(at(state, 1000).intensity).toBeGreaterThan(0.5)
    }
    // What waits for you is the brightest thing on the canvas.
    expect(at('waiting', null).intensity).toBeGreaterThan(at('working', null).intensity)
    expect(at('waiting', null).intensity).toBeGreaterThan(at('failed', null).intensity)
  })

  it('gives each state its colour and shape', () => {
    expect(at('working', 0)).toMatchObject({ tone: 'working', shape: 'working' })
    expect(at('waiting', 0)).toMatchObject({ tone: 'waiting', shape: 'waiting' })
    expect(at('failed', 0)).toMatchObject({ tone: 'failed', shape: 'glow' })
    expect(at('idle', 0, { outputAt: 0 })).toMatchObject({ tone: 'working', shape: 'glow' })
  })

  it('needs frames for work alone: a question, a failure and an idle window hold still', () => {
    expect(at('working', 1000).animating).toBe(true)
    for (const state of ['waiting', 'failed', 'standby'] as const) {
      expect(at(state, 1000).animating).toBe(false)
      expect(at(state, 2500)).toEqual(at(state, 1000))
    }
  })

  it('brightens on output and the flash decays monotonically to nothing', () => {
    const outputAt = 10_000
    let previous = Infinity
    for (let elapsed = 0; elapsed <= WORK_LIGHT_FLASH_MS + 100; elapsed += 20) {
      const light = at('idle', outputAt + elapsed, { outputAt })
      expect(light.intensity).toBeLessThanOrEqual(previous + 1e-9)
      previous = light.intensity
    }
    expect(at('idle', outputAt, { outputAt }).intensity).toBeCloseTo(0.38)
    expect(at('idle', outputAt + 100, { outputAt }).animating).toBe(true)
    expect(at('idle', outputAt + WORK_LIGHT_FLASH_MS + 1, { outputAt })).toMatchObject({
      intensity: 0,
      animating: false,
    })
  })

  it('flares when work ends and keeps a pale rim that is gone after twenty seconds', () => {
    const flashAt = 5_000
    expect(at('standby', flashAt, { flashAt })).toMatchObject({ intensity: 1, tone: 'done' })
    let previous = Infinity
    for (let elapsed = 0; elapsed <= WORK_LIGHT_DONE_MS; elapsed += 250) {
      const light = at('standby', flashAt + elapsed, { flashAt })
      expect(light.intensity).toBeLessThanOrEqual(previous + 1e-9)
      previous = light.intensity
    }
    expect(at('standby', flashAt + WORK_LIGHT_BURST_MS, { flashAt }).intensity).toBeGreaterThan(0.4)
    expect(at('standby', flashAt + WORK_LIGHT_DONE_MS, { flashAt })).toMatchObject({
      intensity: 0,
      animating: false,
    })
  })

  it('flares red once when a run fails, then settles on the failure level', () => {
    const level = at('failed', null).intensity
    expect(at('failed', 1000, { flashAt: 1000 })).toMatchObject({ intensity: 1, tone: 'failed' })
    expect(at('failed', 1000 + WORK_LIGHT_BURST_MS, { flashAt: 1000 }).intensity).toBeCloseTo(level)
  })

  it('fades new light in over 700ms', () => {
    const full = at('failed', 5000).intensity
    expect(at('failed', 1000, { bornAt: 1000 }).intensity).toBe(0)
    expect(at('failed', 1350, { bornAt: 1000 }).intensity).toBeCloseTo(full / 2)
    expect(at('failed', 1700, { bornAt: 1000 })).toMatchObject({
      intensity: full,
      animating: false,
    })
  })

  it('stays within [0, 1] for every state and moment', () => {
    for (const state of ['idle', 'standby', 'working', 'waiting', 'failed'] as const) {
      for (let now = 0; now < 4000; now += 37) {
        const { intensity } = at(state, now, { outputAt: now - 5, flashAt: now - 9 })
        expect(intensity).toBeGreaterThanOrEqual(0)
        expect(intensity).toBeLessThanOrEqual(1)
      }
    }
  })

  it('holds a fixed level without a clock: no breathing, flash or rim under reduced motion', () => {
    for (const state of ['idle', 'standby', 'working', 'waiting', 'failed'] as const) {
      const calm = at(state, null, { outputAt: 0, flashAt: 0, bornAt: 0 })
      expect(calm).toEqual(at(state, null))
      expect(calm.animating).toBe(false)
    }
  })
})
