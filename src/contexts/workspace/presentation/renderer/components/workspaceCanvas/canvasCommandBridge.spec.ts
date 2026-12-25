import { expect, it, vi } from 'vitest'
import { publishCanvasCommands, runCanvasCommand } from './canvasCommandBridge'

const commands = () => ({
  zoomToFit: vi.fn(),
  zoomToSelection: vi.fn(),
  cameraBack: vi.fn(),
  cameraForward: vi.fn(),
  tidyUp: vi.fn(),
})

it('asks only the canvas that is shown, and a late release does not take away the next one', () => {
  const [first, second] = [commands(), commands()]
  const releaseFirst = publishCanvasCommands('a', first)
  runCanvasCommand('a', 'zoomToFit')
  runCanvasCommand('b', 'zoomToFit')
  expect(first.zoomToFit).toHaveBeenCalledTimes(1)

  const releaseSecond = publishCanvasCommands('b', second)
  releaseFirst()
  runCanvasCommand('b', 'tidyUp')
  expect(second.tidyUp).toHaveBeenCalledTimes(1)

  releaseSecond()
  runCanvasCommand('b', 'tidyUp')
  expect(second.tidyUp).toHaveBeenCalledTimes(1)
})
