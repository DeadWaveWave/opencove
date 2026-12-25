import { act, fireEvent, render, screen } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fillWallCells } from './pixelWall/wallCells'
import { WorkspacePixelWall } from './WorkspacePixelWall'

// One call for every frame the wall paints.
vi.mock('./pixelWall/wallCells', () => ({ fillWallCells: vi.fn(() => new Uint8ClampedArray(4)) }))

const DISPLAY_FRAME_MS = 1000 / 60
let now = 0
let pending: FrameRequestCallback | null = null

/** Lets the display run and counts the frames painted. */
function paintedDuring(ms: number): number {
  vi.mocked(fillWallCells).mockClear()
  act(() => {
    for (const end = now + ms; now < end; now += DISPLAY_FRAME_MS) {
      const callback = pending
      pending = null
      callback?.(now)
    }
  })
  return vi.mocked(fillWallCells).mock.calls.length
}

beforeEach(() => {
  now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
    pending = callback
    return 1
  })
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {
    pending = null
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

it('leaves the processor to what you type while it has to paint the dots itself', () => {
  render(
    <ReactFlowProvider>
      <WorkspacePixelWall />
    </ReactFlowProvider>,
  )
  expect(screen.getByTestId('workspace-pixel-wall').dataset.coveWallRenderer).toBe('2d')
  paintedDuring(1000)
  expect(paintedDuring(1000)).toBeGreaterThanOrEqual(11)
  fireEvent.keyDown(document.body, { key: 'a' })
  expect(paintedDuring(500)).toBeLessThanOrEqual(1)
  paintedDuring(500)
  expect(paintedDuring(1000)).toBeGreaterThanOrEqual(11)
})
