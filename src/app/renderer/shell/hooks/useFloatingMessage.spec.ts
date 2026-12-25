import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useFloatingMessage } from './useFloatingMessage'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

function secondsShown(text: string): number {
  const { result, unmount } = renderHook(() => useFloatingMessage())
  act(() => result.current.showMessage(text))
  let seconds = 0
  while (result.current.floatingMessage) {
    act(() => {
      vi.advanceTimersByTime(100)
    })
    seconds += 0.1
  }
  unmount()
  return seconds
}

it('leaves a message on screen for as long as it takes to read', () => {
  expect(secondsShown('Copied')).toBeCloseTo(3.2, 1)
  const missingAgent =
    'Agent launch failed: Codex was not found. Install it, or choose another agent in Settings → Agent.'
  expect(secondsShown(missingAgent)).toBeGreaterThan(6)
  // Fewer characters, but each says more.
  expect(
    secondsShown(
      'Agent 启动失败：没有找到 Codex。请先安装它，或在「设置 → Agent」中改用其他 Agent。',
    ),
  ).toBeGreaterThan(6)
  expect(secondsShown('x'.repeat(2000))).toBeCloseTo(12, 1)
})
