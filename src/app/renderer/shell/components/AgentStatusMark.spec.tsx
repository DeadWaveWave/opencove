import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentStatusMark } from './AgentStatusMark'

const hub = vi.hoisted(() => ({
  event: null as { agentRunState: { state: string; turn: { startedAt: number } } } | null,
  notify: () => undefined as void,
}))
vi.mock('../utils/ptyEventHub', () => ({
  getPtyEventHub: () => ({
    onSessionState: (_sessionId: string, listener: () => void) => {
      hub.notify = listener
      return () => undefined
    },
    getLatestSessionState: () => hub.event,
  }),
}))

function report(startedAt: number): void {
  hub.event = { agentRunState: { state: 'working', turn: { startedAt } } }
}

describe('AgentStatusMark', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 })
  })
  afterEach(() => {
    vi.useRealTimers()
    hub.event = null
  })

  it('times the running turn, second by second, and stops its clock when it goes', () => {
    report(1_000_000 - 72_000)
    const { container, unmount } = render(<AgentStatusMark state="working" sessionId="s-1" />)
    expect(container.textContent).toBe('1:12')
    act(() => vi.advanceTimersByTime(3_000))
    expect(container.textContent).toBe('1:15')
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('shows no time until somebody saw the turn begin', () => {
    const { container } = render(<AgentStatusMark state="working" sessionId="s-1" />)
    expect(container.textContent).toBe('')
    expect(container.querySelectorAll('.cove-status-pill__dots > i')).toHaveLength(3)
    report(1_000_000 - 5_000)
    act(() => hub.notify())
    expect(container.textContent).toBe('0:05')
  })

  it('times nothing while the agent waits', () => {
    report(1)
    const { container } = render(<AgentStatusMark state="waiting" sessionId="s-1" />)
    expect(container.textContent).toBe('')
    expect(vi.getTimerCount()).toBe(0)
  })
})
