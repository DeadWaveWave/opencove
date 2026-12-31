import { act, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAgentAccessNoticeStore } from '@contexts/settings/presentation/renderer/agentAccessNoticeStore'
import { useAppStore } from '../store/useAppStore'
import { ShellNotices } from './ShellNotices'

const original = useAppStore.getState()
const originalQuestion = useAgentAccessNoticeStore.getState()
afterEach(() =>
  act(() => {
    useAppStore.setState(original, true)
    useAgentAccessNoticeStore.setState(originalQuestion, true)
  }),
)

it('puts every notice into a live region that was there before it', () => {
  Object.defineProperty(window, 'opencoveApi', {
    configurable: true,
    value: { meta: { isTest: false, runtime: 'electron' } },
  })
  const { container } = render(<ShellNotices isSidebarOpen={false} onOpenSettings={vi.fn()} />)
  const live = [...container.querySelectorAll('[aria-live]')]
  expect(live).toHaveLength(1)

  act(() => {
    useAppStore.setState({ persistNotice: { tone: 'error', message: 'Changes are not saved.' } })
    useAgentAccessNoticeStore.setState({ state: 'asked' })
  })
  for (const id of ['persist-notice-row', 'agent-access-notice']) {
    expect(screen.getByTestId(id).closest('[aria-live]')).toBe(live[0])
  }
})
