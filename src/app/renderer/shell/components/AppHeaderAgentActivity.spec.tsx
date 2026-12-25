import React from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyUiLanguage } from '@app/renderer/i18n'
import type { AgentRunSnapshot } from '@shared/contracts/dto/agentRunState'
import { useAgentWaitingSinceStore } from '../hooks/useAgentWaitingSince'
import type { AgentActivityReference, AgentActivitySummary } from '../utils/agentActivitySummary'
import { AppHeaderAgentActivity } from './AppHeaderAgentActivity'

const hub = vi.hoisted(() => ({ state: null as { agentRunState: AgentRunSnapshot } | null }))
vi.mock('../utils/ptyEventHub', () => ({
  getPtyEventHub: () => ({
    onSessionState: () => () => undefined,
    getLatestSessionState: () => hub.state,
  }),
}))

const originalApi = window.opencoveApi

function agent(workspaceId: string, nodeId: string, title: string): AgentActivityReference {
  return {
    workspaceId,
    projectName: workspaceId,
    projectIconId: null,
    sessionId: null,
    nodeId,
    title,
    spaceName: null,
    provider: 'codex',
  }
}

const busy: AgentActivitySummary = {
  waiting: [agent('alpha', 'a-2', 'Review API'), agent('beta', 'b-1', 'Fix login')],
  working: [agent('alpha', 'a-1', 'Write docs')],
}

function Harness({
  summary,
  canPreviewOnHover,
  onFocusAgent = vi.fn(),
}: {
  summary: AgentActivitySummary
  canPreviewOnHover?: boolean
  onFocusAgent?: (workspaceId: string, nodeId: string) => void
}): React.JSX.Element {
  const [isOpen, setIsOpen] = React.useState(false)
  return (
    <AppHeaderAgentActivity
      summary={summary}
      isOpen={isOpen}
      onOpenChange={setIsOpen}
      canPreviewOnHover={canPreviewOnHover}
      onFocusAgent={onFocusAgent}
    />
  )
}

const pill = () => screen.getByTestId('app-header-agent-activity')
const list = () => screen.queryByTestId('app-header-agent-activity-list')

describe('AppHeaderAgentActivity', () => {
  beforeEach(async () => {
    await applyUiLanguage('en')
    window.opencoveApi = { ...originalApi, pty: {} } as typeof window.opencoveApi
  })

  afterEach(() => {
    vi.useRealTimers()
    hub.state = null
    window.opencoveApi = originalApi
    useAgentWaitingSinceStore.setState({ observations: new Map() })
  })

  it('says how many agents wait, and opens the list on click', () => {
    render(<Harness summary={busy} />)
    expect(pill()).toHaveAccessibleName('2 agents need you. Show agents')
    expect(pill()).toHaveTextContent('2 need you')
    expect(pill()).toHaveAttribute('data-tone', 'waiting')
    expect(pill()).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(pill())
    expect(pill()).toHaveAttribute('aria-expanded', 'true')
    const sections = within(list()!).getAllByRole('group')
    expect(sections.map(section => section.getAttribute('aria-label'))).toEqual([
      'Needs you',
      'Working',
    ])
    expect(
      within(sections[0]!)
        .getAllByRole('button')
        .map(row => row.textContent),
    ).toEqual([expect.stringContaining('Review API'), expect.stringContaining('Fix login')])
  })

  it('says on each row what the agent needs, where it is and how long it waited', () => {
    vi.useFakeTimers({ now: 10 * 60_000 })
    useAgentWaitingSinceStore.setState({
      observations: new Map([
        ['a-2', { status: 'waiting', waitingSinceMs: null }],
        ['b-1', { status: 'waiting', waitingSinceMs: 8 * 60_000 }],
      ]),
    })
    render(
      <Harness
        summary={{
          waiting: [
            { ...busy.waiting[0]!, blockedReason: 'permission' },
            { ...busy.waiting[1]!, spaceName: 'auth' },
          ],
          working: [],
        }}
      />,
    )
    fireEvent.click(pill())
    const [first, second] = within(list()!).getAllByRole('button')
    expect(first).toHaveTextContent('Review APINeeds approval · alpha / Project canvas')
    expect(second).toHaveTextContent('Fix login2 min agoNeeds your answer · beta / auth')
    expect(second).toHaveAccessibleName('Fix login, beta / auth, Needs your answer, 2 min ago')
  })

  it('quotes the question a blocked agent asks', () => {
    const question = {
      state: 'waiting',
      turn: null,
      blockedReason: 'question',
      blockedSummary: { kind: 'question', questions: [{ question: 'Drop the old table?' }] },
    } as unknown as AgentRunSnapshot
    hub.state = { agentRunState: question }
    render(
      <Harness
        summary={{ waiting: [{ ...busy.waiting[0]!, sessionId: 'session-1' }], working: [] }}
      />,
    )
    fireEvent.click(pill())
    expect(within(list()!).getByText('Drop the old table?')).toBeTruthy()
  })

  it('jumps to the agent a row names and closes', () => {
    const onFocusAgent = vi.fn()
    render(<Harness summary={busy} onFocusAgent={onFocusAgent} />)
    fireEvent.click(pill())
    fireEvent.click(within(list()!).getByRole('button', { name: /Fix login/ }))
    expect(onFocusAgent).toHaveBeenCalledWith('beta', 'b-1')
    expect(list()).toBeNull()
  })

  it('opens after a short hover and stays while the pointer crosses into the list', () => {
    vi.useFakeTimers()
    render(<Harness summary={busy} />)
    fireEvent.pointerEnter(pill(), { pointerType: 'mouse' })
    act(() => vi.advanceTimersByTime(100))
    expect(list()).toBeNull()
    act(() => vi.advanceTimersByTime(60))
    expect(list()).not.toBeNull()

    fireEvent.pointerLeave(pill(), { pointerType: 'mouse' })
    act(() => vi.advanceTimersByTime(200))
    fireEvent.pointerEnter(list()!, { pointerType: 'mouse' })
    act(() => vi.advanceTimersByTime(400))
    expect(list()).not.toBeNull()

    fireEvent.pointerLeave(list()!, { pointerType: 'mouse' })
    act(() => vi.advanceTimersByTime(310))
    expect(list()).toBeNull()
  })

  it('leaves another open panel alone on hover, but not on click', () => {
    vi.useFakeTimers()
    render(<Harness summary={busy} canPreviewOnHover={false} />)
    fireEvent.pointerEnter(pill(), { pointerType: 'mouse' })
    act(() => vi.advanceTimersByTime(400))
    expect(list()).toBeNull()
    fireEvent.click(pill())
    expect(list()).not.toBeNull()
  })

  it('keeps a list it opened by hover once the pill is clicked', () => {
    vi.useFakeTimers()
    render(<Harness summary={busy} />)
    fireEvent.pointerEnter(pill(), { pointerType: 'mouse' })
    act(() => vi.advanceTimersByTime(160))
    fireEvent.click(pill())
    fireEvent.pointerLeave(pill(), { pointerType: 'mouse' })
    act(() => vi.advanceTimersByTime(400))
    expect(list()).not.toBeNull()
    fireEvent.click(pill())
    expect(list()).toBeNull()
  })

  it('walks the rows from the keyboard and returns to the pill on Escape', () => {
    vi.useFakeTimers()
    render(<Harness summary={busy} />)
    pill().focus()
    fireEvent.keyDown(pill(), { key: 'ArrowDown' })
    act(() => vi.runOnlyPendingTimers())
    const rows = within(list()!).getAllByRole('button')
    expect(rows[0]).toHaveFocus()
    fireEvent.keyDown(rows[0]!, { key: 'ArrowDown' })
    expect(rows[1]).toHaveFocus()
    fireEvent.keyDown(rows[1]!, { key: 'End' })
    expect(rows[2]).toHaveFocus()
    fireEvent.keyDown(rows[2]!, { key: 'ArrowDown' })
    expect(rows[0]).toHaveFocus()
    fireEvent.keyDown(rows[0]!, { key: 'Escape' })
    expect(list()).toBeNull()
    expect(pill()).toHaveFocus()
  })

  it('counts the agents at work while nobody waits, and shows nothing when idle', () => {
    const { rerender } = render(<Harness summary={{ waiting: [], working: busy.working }} />)
    expect(pill()).toHaveAttribute('data-tone', 'working')
    expect(pill()).toHaveTextContent(/^1$/)
    expect(pill()).toHaveAccessibleName('1 agent working. Show agents')
    fireEvent.click(pill())
    expect(within(list()!).getAllByRole('group')).toHaveLength(1)

    rerender(<Harness summary={{ waiting: [], working: [] }} />)
    expect(screen.queryByTestId('app-header-agent-activity')).toBeNull()
  })
})
