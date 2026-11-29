import { vi } from 'vitest'

// Import this after React and before @xyflow/react: d3-timer captures its clock and its frame
// function when @xyflow/system loads, so d3 transitions run on the fake clock only if the fake
// clock is installed first.
vi.useFakeTimers({
  toFake: [
    'setTimeout',
    'clearTimeout',
    'setInterval',
    'clearInterval',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'performance',
    'Date',
  ],
})
