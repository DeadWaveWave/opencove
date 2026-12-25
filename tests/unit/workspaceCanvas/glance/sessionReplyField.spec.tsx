import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Node } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bindAppStatePort } from '../../../../src/app/renderer/appStatePort/appStatePort'
import { MessageSelectedAgents } from '../../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/glance/MessageSelectedAgents'
import {
  SessionReplyField,
  type ReplyTarget,
} from '../../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/glance/SessionReplyField'
import { useSessionReplyStore } from '../../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/glance/sessionReplyStore'
import type { TerminalNodeData } from '../../../../src/contexts/workspace/presentation/renderer/types'
import { createAppError } from '../../../../src/shared/errors/appError'

const invoke = vi.fn()
const setFocusRequest = vi.fn()

function target(nodeId: string, status = 'standby', provider = 'claude-code'): ReplyTarget {
  return {
    nodeId,
    title: `Agent ${nodeId}`,
    data: {
      kind: 'agent',
      title: `Agent ${nodeId}`,
      titlePinnedByUser: true,
      sessionId: `s-${nodeId}`,
      status: 'running',
      agent: { provider, taskId: null },
      agentRuntimeObservation: {
        status,
        source: 'claude_hook',
        hookInstallState: 'installed',
        degraded: false,
        ...(status === 'waiting' ? { blockedReason: 'permission' } : {}),
      },
    } as unknown as TerminalNodeData,
  }
}
const input = () => screen.getByTestId<HTMLTextAreaElement>('session-reply-input')
const type = (text: string) => fireEvent.change(input(), { target: { value: text } })
const enter = (over = {}) => fireEvent.keyDown(input(), { key: 'Enter', ...over })

beforeEach(() => {
  invoke.mockReset()
  setFocusRequest.mockReset()
  useSessionReplyStore.setState({ replies: {} })
  Object.assign(window, { opencoveApi: { controlSurface: { invoke } } })
  const state = { activeWorkspaceId: 'w1', setFocusRequest }
  bindAppStatePort(
    Object.assign((select: (value: typeof state) => unknown) => select(state), {
      getState: () => state,
      setState: () => undefined,
    }) as never,
  )
})
afterEach(() => vi.useRealTimers())

describe('SessionReplyField', () => {
  it('sends once on Enter, not on Shift+Enter or while composing', async () => {
    invoke.mockResolvedValue({})
    const onDone = vi.fn()
    render(<SessionReplyField targets={[target('a')]} onDone={onDone} />)
    type('go on')
    enter({ shiftKey: true })
    enter({ isComposing: true })
    expect(invoke).not.toHaveBeenCalled()
    vi.useFakeTimers()
    enter()
    enter()
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(invoke).toHaveBeenCalledWith({
      kind: 'command',
      id: 'agent.prompt',
      // The Worker has to answer before the app stops waiting for it, after 15 seconds.
      payload: { nodeId: 'a', text: 'go on', whenBusy: 'steer', timeoutMs: 12_000 },
    })
    await act(async () => vi.advanceTimersByTimeAsync(0))
    expect(input().value).toBe('')
    expect(screen.getByRole('status').textContent).toBe('Delivered')
    await act(async () => vi.advanceTimersByTimeAsync(5_000))
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('keeps the text of a refused message, also after the field was gone', async () => {
    invoke.mockRejectedValue(
      createAppError('agent.busy', { details: { submitDispatchAttempted: false } }),
    )
    const { unmount } = render(<SessionReplyField targets={[target('a')]} />)
    type('go on')
    enter()
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Not sent'))
    unmount()
    render(<SessionReplyField targets={[target('a')]} />)
    expect(input().value).toBe('go on')
    expect(invoke).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: /Open window/ }))
    expect(setFocusRequest.mock.calls[0]?.[0](null)).toEqual({
      kind: 'node',
      workspaceId: 'w1',
      nodeId: 'a',
      sequence: 1,
      focusInput: true,
    })
  })

  it('offers the window instead of a field while the agent waits for you', () => {
    render(<SessionReplyField targets={[target('a', 'waiting')]} />)
    expect(screen.queryByTestId('session-reply-input')).toBeNull()
    expect(screen.getByRole('status').textContent).toContain('Approve it in its window')
    expect(screen.getByRole('button', { name: /Open window/ })).toBeTruthy()
  })

  it('keeps a draft and the keyboard when the agent starts to wait while you type', () => {
    const { rerender } = render(<SessionReplyField targets={[target('a', 'running')]} />)
    act(() => input().focus())
    type('also the docs')
    rerender(<SessionReplyField targets={[target('a', 'waiting')]} />)
    expect(document.activeElement).toBe(input())
    expect(input().value).toBe('also the docs')
    expect(screen.getByTestId<HTMLButtonElement>('session-reply-send').disabled).toBe(true)
    expect(screen.getByRole('status').textContent).toContain('Approve it in its window')
    enter()
    expect(invoke).not.toHaveBeenCalled()
  })

  it('takes the keyboard back from the Send button, which is off while the message travels', () => {
    invoke.mockReturnValue(new Promise(() => undefined))
    render(<SessionReplyField targets={[target('a')]} />)
    type('go on')
    const send = screen.getByTestId<HTMLButtonElement>('session-reply-send')
    act(() => send.focus())
    fireEvent.click(send)
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(send.disabled).toBe(true)
    expect(document.activeElement).toBe(input())
  })

  it('stays for the next message you start while it still says delivered', async () => {
    vi.useFakeTimers()
    invoke.mockResolvedValue({})
    const onDone = vi.fn()
    render(<SessionReplyField targets={[target('a')]} onDone={onDone} />)
    type('one')
    enter()
    await act(async () => vi.advanceTimersByTimeAsync(0))
    expect(screen.getByRole('status').textContent).toBe('Delivered')
    type('two')
    await act(async () => vi.advanceTimersByTimeAsync(5_000))
    expect(input().value).toBe('two')
    expect(onDone).not.toHaveBeenCalled()
  })

  it('Escape leaves and keeps the draft', async () => {
    const onDone = vi.fn()
    render(<SessionReplyField targets={[target('a')]} autoFocus onDone={onDone} />)
    await waitFor(() => expect(document.activeElement).toBe(input()))
    type('later')
    fireEvent.keyDown(input(), { key: 'Escape' })
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(input().value).toBe('later')
  })
})

describe('MessageSelectedAgents', () => {
  const node = (value: ReplyTarget) =>
    ({ id: value.nodeId, data: value.data, position: { x: 0, y: 0 } }) as Node<TerminalNodeData>
  const message = (nodes: Node<TerminalNodeData>[], selected = nodes.map(({ id }) => id)) => (
    <MessageSelectedAgents nodes={nodes} windowIds={new Set(selected)} />
  )

  it('needs two agents in the selection', () => {
    render(
      <MessageSelectedAgents
        nodes={[node(target('a')), node(target('b'))]}
        windowIds={new Set(['a', 'a-note'])}
      />,
    )
    expect(screen.queryByTestId('message-selected-agents')).toBeNull()
  })

  it('counts only the agents that can take the message', () => {
    render(message([node(target('a')), node(target('b', 'waiting'))]))
    fireEvent.click(screen.getByTestId('message-selected-agents'))
    expect(input().placeholder).toBe('Tell 1 agent')
    expect(input().getAttribute('aria-label')).toBe('Message 1 agent')
  })

  it('stays open for another selection when an earlier message arrives', async () => {
    const arrivals: (() => void)[] = []
    invoke.mockImplementation(() => new Promise(resolve => arrivals.push(() => resolve({}))))
    const nodes = ['a', 'b', 'c'].map(id => node(target(id)))
    const { rerender } = render(message(nodes, ['a', 'b']))
    fireEvent.click(screen.getByTestId('message-selected-agents'))
    type('commit now')
    enter()
    fireEvent.keyDown(input(), { key: 'Escape' })
    expect(screen.queryByTestId('session-reply-input')).toBeNull()

    rerender(message(nodes))
    fireEvent.click(screen.getByTestId('message-selected-agents'))
    type('wait for me')
    vi.useFakeTimers()
    arrivals.forEach(arrive => arrive())
    await act(async () => vi.advanceTimersByTimeAsync(5_000))
    expect(input().value).toBe('wait for me')
  })

  it('keeps what you type when an agent leaves the group, and closes only when you do', () => {
    const nodes = (...ended: string[]) =>
      ['a', 'b', 'c'].map(id => {
        const { data, ...rest } = target(id)
        const status = ended.includes(id) ? 'exited' : 'running'
        return node({ ...rest, data: { ...data, status } as TerminalNodeData })
      })
    const { rerender } = render(message(nodes()))
    fireEvent.click(screen.getByTestId('message-selected-agents'))
    act(() => input().focus())
    type('commit now')
    rerender(message(nodes('c')))
    expect(input().value).toBe('commit now')
    rerender(message(nodes('b', 'c')))
    expect(input().value).toBe('commit now')
    expect(document.activeElement).toBe(input())

    fireEvent.keyDown(input(), { key: 'Escape' })
    expect(screen.queryByTestId('message-selected-agents')).toBeNull()
    rerender(message(nodes()))
    expect(screen.queryByTestId('session-reply-input')).toBeNull()
  })

  it('closes once everyone has the message, also when they all wait for you by then', async () => {
    invoke.mockResolvedValue({})
    const nodes = (status?: string) => ['a', 'b'].map(id => node(target(id, status)))
    const { rerender } = render(message(nodes()))
    fireEvent.click(screen.getByTestId('message-selected-agents'))
    type('commit now')
    vi.useFakeTimers()
    enter()
    await act(async () => vi.advanceTimersByTimeAsync(0))
    rerender(message(nodes('waiting')))
    await act(async () => vi.advanceTimersByTimeAsync(5_000))
    expect(screen.queryByTestId('session-reply')).toBeNull()
  })

  it('takes the next message for those who are left when the one that refused has ended', async () => {
    invoke.mockImplementation(async ({ payload }: { payload: { nodeId: string } }) => {
      if (payload.nodeId === 'b') {
        throw createAppError('agent.not_running')
      }
      return {}
    })
    const nodes = (status: string) =>
      ['a', 'b', 'c'].map(id => {
        const { data, ...rest } = target(id)
        const own = id === 'b' ? { ...data, status } : data
        return node({ ...rest, data: own as TerminalNodeData })
      })
    const { rerender } = render(message(nodes('running')))
    fireEvent.click(screen.getByTestId('message-selected-agents'))
    type('commit now')
    enter()
    await waitFor(() =>
      expect(screen.getByTestId('session-reply-target-b').textContent).toContain('Not sent'),
    )
    rerender(message(nodes('exited')))
    invoke.mockClear()
    enter()
    expect(invoke).not.toHaveBeenCalled()
    type('and push')
    enter()
    expect(invoke.mock.calls.map(([{ payload }]) => [payload.nodeId, payload.text])).toEqual([
      ['a', 'and push'],
      ['c', 'and push'],
    ])
  })

  it('tells each agent once, and sends again only to the one that refused', async () => {
    invoke.mockImplementation(async ({ payload }: { payload: { nodeId: string } }) => {
      if (payload.nodeId === 'b') {
        throw createAppError('agent.state_unknown')
      }
      return {}
    })
    render(
      <MessageSelectedAgents
        nodes={[
          node(target('a')),
          node(target('b')),
          node(target('c', 'waiting')),
          node(target('d', 'standby', 'opencode')),
          node(target('elsewhere')),
        ]}
        windowIds={new Set(['a', 'b', 'c', 'd'])}
      />,
    )
    expect(screen.getByTestId('message-selected-agents').textContent).toBe('Message 4 agents')
    fireEvent.click(screen.getByTestId('message-selected-agents'))
    expect(input().placeholder).toBe('Tell 2 agents')
    await waitFor(() => expect(document.activeElement).toBe(input()))
    expect(screen.getByTestId('session-reply-target-c').textContent).toContain('Needs approval')
    expect(screen.getByTestId('session-reply-target-d').textContent).toContain('its window')
    type('commit now')
    enter()
    await waitFor(() =>
      expect(screen.getByTestId('session-reply-target-b').textContent).toContain('Not sent'),
    )
    expect(screen.getByTestId('session-reply-target-a').textContent).toContain('Delivered')
    expect(input().value).toBe('commit now')
    enter()
    expect(invoke.mock.calls.map(([request]) => request.payload.nodeId)).toEqual(['a', 'b', 'b'])
  })
})
