import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  TerminalNodeAgentEndedBar,
  TerminalNodeAgentErrorNotice,
} from '@/contexts/workspace/presentation/renderer/components/terminalNode/TerminalNodeAgentLifecycle'

describe('TerminalNodeAgentErrorNotice', () => {
  it('names what happened and retries from the notice', async () => {
    const onRetry = vi.fn(async () => undefined)
    render(<TerminalNodeAgentErrorNotice message="spawn codex ENOENT" onRetry={onRetry} />)

    expect(screen.getByText(/could not start|没能启动/i)).toBeVisible()
    expect(screen.getByText('spawn codex ENOENT')).toBeVisible()
    fireEvent.click(screen.getByTestId('terminal-node-agent-error-retry'))
    await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(1))
  })

  it('folds a long error and unfolds it on request', () => {
    const message = `first line\n${'x'.repeat(200)}`
    render(<TerminalNodeAgentErrorNotice message={message} />)

    const text = screen.getByText(/first line/)
    expect(text).toHaveAttribute('data-folded', 'true')
    fireEvent.click(screen.getByRole('button', { name: /show all|展开全部/i }))
    expect(text).not.toHaveAttribute('data-folded')
  })
})

describe('TerminalNodeAgentEndedBar', () => {
  it('continues the session and shows a failure in place', async () => {
    const onContinue = vi.fn(async () => {
      throw new Error('resume refused')
    })
    render(<TerminalNodeAgentEndedBar onContinue={onContinue} />)

    expect(screen.getByTestId('terminal-node-agent-ended')).toHaveTextContent(
      /session ended|会话已结束/i,
    )
    fireEvent.click(screen.getByTestId('terminal-node-agent-continue'))
    expect(await screen.findByText('resume refused')).toBeVisible()
  })

  it('offers a new session beside the window, and only that when nothing can be resumed', async () => {
    const onNewSession = vi.fn(async () => undefined)
    const { rerender } = render(
      <TerminalNodeAgentEndedBar onContinue={async () => undefined} onNewSession={onNewSession} />,
    )
    expect(screen.getByTestId('terminal-node-agent-continue')).toBeVisible()
    fireEvent.click(screen.getByTestId('terminal-node-agent-new-session'))
    await waitFor(() => expect(onNewSession).toHaveBeenCalledTimes(1))

    rerender(<TerminalNodeAgentEndedBar onNewSession={onNewSession} />)
    expect(screen.queryByTestId('terminal-node-agent-continue')).toBeNull()
    expect(screen.getByTestId('terminal-node-agent-new-session')).toBeVisible()
  })
})
