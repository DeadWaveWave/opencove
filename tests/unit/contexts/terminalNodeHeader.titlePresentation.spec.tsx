import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { TerminalNodeHeader } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/TerminalNodeHeader'

describe('TerminalNodeHeader agent title presentation', () => {
  it('shows "New session" with the model beside it before the session has a title', () => {
    render(
      <TerminalNodeHeader
        title="gpt-5.2-codex"
        titlePresentation={{ kind: 'placeholder', model: 'gpt-5.2-codex' }}
        kind="agent"
        status="running"
        onTitleCommit={vi.fn()}
        onClose={() => undefined}
      />,
    )

    const display = screen.getByTestId('terminal-node-title-display')
    expect(display).toHaveTextContent(/^New session$/)
    // The model sits beside the status, outside the title text.
    expect(screen.getByText('gpt-5.2-codex')).toHaveClass('terminal-node__title-model')

    fireEvent.click(display)
    expect(screen.getByTestId('terminal-node-inline-title-input')).toHaveValue('')
    expect(screen.getByText(/Clear for the automatic title/)).toBeVisible()
  })

  it('marks automatic and user-set titles differently', () => {
    const { rerender } = render(
      <TerminalNodeHeader
        title="Fix login redirect"
        titlePresentation={{ kind: 'auto' }}
        kind="agent"
        status="running"
        onTitleCommit={vi.fn()}
        onClose={() => undefined}
      />,
    )

    expect(screen.getByTestId('terminal-node-title-auto-marker')).toBeInTheDocument()
    expect(screen.queryByTestId('terminal-node-title-pinned-marker')).toBeNull()

    rerender(
      <TerminalNodeHeader
        title="My name"
        titlePresentation={{ kind: 'pinned' }}
        kind="agent"
        status="running"
        onTitleCommit={vi.fn()}
        onClose={() => undefined}
      />,
    )

    expect(screen.getByTestId('terminal-node-title-pinned-marker')).toBeInTheDocument()
    expect(screen.queryByTestId('terminal-node-title-auto-marker')).toBeNull()
  })
})
