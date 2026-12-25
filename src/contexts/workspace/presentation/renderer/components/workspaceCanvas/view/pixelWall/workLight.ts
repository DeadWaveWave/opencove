import type { AgentRuntimeStatus } from '@contexts/agent/domain/types'
import type { WallLightTone } from './wallPalette'
import type { WallLightShape } from './wallWorkLight'

/** What a window's light says (Tide): derived from its state, never stored (I7). */
export type WorkLightState = 'idle' | 'standby' | 'working' | 'waiting' | 'failed'

const LEVEL = { idle: 0, standby: 0, working: 0.68, waiting: 0.84, failed: 0.6 }
/** Output energy stops requesting frames once its contribution is below 0.01. */
export const WORK_LIGHT_FLASH_MS = 520 * Math.log(38)
export const WORK_LIGHT_BURST_MS = 1500
/** A finished window keeps a rim of light this long, so a glance shows what just ended. */
export const WORK_LIGHT_DONE_MS = 20_000
const BIRTH_MS = 700

/** Stable across remeasurement and reload; windows breathe with their own phase. */
export function workLightSeed(id: string): number {
  let hash = 2166136261
  for (let index = 0; index < id.length; index++) {
    hash = Math.imul(hash ^ id.charCodeAt(index), 16777619)
  }
  return (hash >>> 0) / 4294967296
}

export function resolveWorkLightState(
  isAgent: boolean,
  status: AgentRuntimeStatus | null,
): WorkLightState {
  if (!isAgent) {
    return 'idle'
  }
  switch (status) {
    case 'running':
    case 'restoring':
      return 'working'
    case 'waiting':
      return 'waiting'
    case 'failed':
      return 'failed'
    default:
      return 'standby'
  }
}

export interface WorkLight {
  /** 0–1: how strongly the light reaches the water around the window. */
  intensity: number
  tone: WallLightTone
  shape: WallLightShape
  /** Whether the light changes on its own, so the wall needs more frames. */
  animating: boolean
}

/**
 * A window's light at `now` (ms), or a fixed level without a clock (reduced motion, a still
 * wall): no breathing, flash or glow. A window that is not working casts none, except for a rim
 * while output arrives and after its work ends. Bounded to [0, 1]; both only decay.
 */
export function resolveWorkLight({
  state,
  now,
  outputAt,
  flashAt,
  bornAt = null,
}: {
  state: WorkLightState
  now: number | null
  outputAt: number | null
  flashAt: number | null
  bornAt?: number | null
}): WorkLight {
  const tone = state === 'waiting' || state === 'failed' ? state : 'working'
  const shape = state === 'working' || state === 'waiting' ? state : 'glow'
  const light: WorkLight = { intensity: LEVEL[state], tone, shape, animating: false }
  if (now === null) {
    return light
  }
  if (state === 'working') {
    light.animating = true
  } else if (state === 'waiting') {
    light.intensity += 0.08 * Math.sin((2 * Math.PI * now) / 3600)
    light.animating = true
  }
  const sinceOutput = outputAt === null ? Infinity : now - outputAt
  if (sinceOutput >= 0 && sinceOutput < WORK_LIGHT_FLASH_MS) {
    light.intensity += 0.38 * Math.exp(-sinceOutput / 520)
    light.animating = true
  }
  const sinceFlash = flashAt === null ? Infinity : now - flashAt
  if (sinceFlash >= 0 && sinceFlash < WORK_LIGHT_DONE_MS && state !== 'working') {
    const burst = 0.5 * Math.max(0, 1 - sinceFlash / WORK_LIGHT_BURST_MS) ** 2
    const rim = state === 'standby' ? 0.5 * (1 - sinceFlash / WORK_LIGHT_DONE_MS) : 0
    if (burst + rim > light.intensity && state === 'standby') {
      light.tone = 'done'
    }
    light.intensity += burst + rim
    light.animating ||= burst + rim > 0
  }
  if (bornAt !== null && now - bornAt < BIRTH_MS) {
    light.intensity *= Math.max(0, (now - bornAt) / BIRTH_MS)
    light.animating = true
  }
  light.intensity = Math.min(1, Math.max(0, light.intensity))
  return light
}
