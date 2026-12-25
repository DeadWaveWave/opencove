import { beforeEach, describe, expect, it } from 'vitest'
import type { CameraView } from './cameraFraming'
import {
  recordSettledCamera,
  resetCameraHistoryForTests,
  stepCameraHistory,
  toggleCameraZoom,
} from './cameraHistory'

const size = { width: 1000, height: 800 }
const at = (x: number, zoom = 1): CameraView => ({ x, y: 0, zoom })

function travel(workspaceId: string, ...xs: number[]): void {
  xs.slice(1).forEach((x, index) => recordSettledCamera(workspaceId, at(x), at(xs[index]!), size))
}

describe('camera history', () => {
  beforeEach(resetCameraHistoryForTests)

  it('steps back and forward through the places the camera rested, and stops at the ends', () => {
    travel('a', 0, 1000, 2000)
    expect(stepCameraHistory('a', -1, at(2000), size)).toEqual(at(1000))
    // Landing there is the step's own move, not a new place.
    recordSettledCamera('a', at(1000), at(2000), size)
    expect(stepCameraHistory('a', -1, at(1000), size)).toEqual(at(0))
    recordSettledCamera('a', at(0), at(1000), size)
    expect(stepCameraHistory('a', -1, at(0), size)).toBeNull()
    expect(stepCameraHistory('a', 1, at(0), size)).toEqual(at(1000))
  })

  it('steps on while the last step is still flying', () => {
    travel('a', 0, 1000, 2000)
    stepCameraHistory('a', -1, at(2000), size)
    expect(stepCameraHistory('a', -1, at(1500), size)).toEqual(at(0))
    expect(stepCameraHistory('a', 1, at(700), size)).toEqual(at(1000))
  })

  it('drops the views ahead when the camera goes somewhere new', () => {
    travel('a', 0, 1000, 2000)
    stepCameraHistory('a', -1, at(2000), size)
    recordSettledCamera('a', at(1000), at(2000), size)
    recordSettledCamera('a', at(5000), at(1000), size)
    expect(stepCameraHistory('a', 1, at(5000), size)).toBeNull()
    expect(stepCameraHistory('a', -1, at(5000), size)).toEqual(at(1000))
  })

  it('takes a nudge as the same place, and returns to where it left off there', () => {
    travel('a', 0, 1000, 1050)
    expect(stepCameraHistory('a', -1, at(1050), size)).toEqual(at(0))
    recordSettledCamera('a', at(0), at(1050), size)
    expect(stepCameraHistory('a', 1, at(0), size)).toEqual(at(1050))
  })

  it('leaves a place by many small steps too', () => {
    travel('a', 0, 200, 400)
    expect(stepCameraHistory('a', -1, at(400), size)).toEqual(at(200))
  })

  it('counts a pan that has not come to rest', () => {
    travel('a', 0, 1000)
    expect(stepCameraHistory('a', -1, at(3000), size)).toEqual(at(1000))
  })

  it('keeps one list for each project, and fifty views at most', () => {
    travel('a', ...Array.from({ length: 80 }, (_, index) => index * 1000))
    travel('b', 0, 1000)
    let steps = 0
    for (
      let view = stepCameraHistory('a', -1, at(79_000), size);
      view;
      view = stepCameraHistory('a', -1, view, size)
    ) {
      steps += 1
    }
    expect(steps).toBe(49)
    expect(stepCameraHistory('b', -1, at(1000), size)).toEqual(at(0))
  })
})

describe('a zoom that a second press undoes', () => {
  beforeEach(resetCameraHistoryForTests)

  const press = (key: string, target: CameraView, current: CameraView, nowMs: number) =>
    toggleCameraZoom('a', key, target, current, { size, nowMs, durationMs: 200 })

  it('goes there, returns, and goes there again', () => {
    expect(press('all', at(500, 0.3), at(0), 0)).toEqual(at(500, 0.3))
    expect(press('all', at(500, 0.3), at(500, 0.3), 1000)).toEqual(at(0))
    expect(press('all', at(500, 0.3), at(0), 2000)).toEqual(at(500, 0.3))
  })

  it('knows its way back when pressed again in flight', () => {
    press('all', at(500, 0.3), at(0), 0)
    expect(press('all', at(500, 0.3), at(200, 0.6), 100)).toEqual(at(0))
    expect(press('all', at(500, 0.3), at(100, 0.8), 150)).toEqual(at(500, 0.3))
    expect(press('all', at(500, 0.3), at(500, 0.3), 1000)).toEqual(at(0))
  })

  it('zooms again when what it shows has grown, and still returns to where you were', () => {
    press('all', at(500, 0.3), at(0), 0)
    expect(press('all', at(900, 0.2), at(500, 0.3), 1000)).toEqual(at(900, 0.2))
    expect(press('all', at(900, 0.2), at(900, 0.2), 2000)).toEqual(at(0))
  })

  it('zooms again, from here, after the camera was moved by hand', () => {
    press('n-1', at(500), at(0), 0)
    expect(press('n-1', at(500), at(800), 1000)).toEqual(at(500))
    expect(press('n-1', at(500), at(500), 2000)).toEqual(at(800))
  })

  it('returns as a step back, so forward leads to the zoom again', () => {
    recordSettledCamera('a', at(1000), at(0), size)
    press('all', at(500, 0.3), at(1000), 0)
    recordSettledCamera('a', at(500, 0.3), at(1000), size)
    press('all', at(500, 0.3), at(500, 0.3), 1000)
    recordSettledCamera('a', at(1000), at(500, 0.3), size)
    expect(stepCameraHistory('a', 1, at(1000), size)).toEqual(at(500, 0.3))
  })
})
