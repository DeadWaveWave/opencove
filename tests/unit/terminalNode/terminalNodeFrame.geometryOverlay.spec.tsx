import React, { act } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TerminalNodeFrame } from '@/contexts/workspace/presentation/renderer/components/terminalNode/TerminalNodeFrame'
import { TerminalGeometryFeedback } from '@/contexts/workspace/presentation/renderer/components/terminalNode/TerminalGeometryFeedback'
import { useTerminalBodyClickFallback } from '@/contexts/workspace/presentation/renderer/components/terminalNode/useTerminalBodyClickFallback'
import {
  beginTerminalGeometryCommit,
  markTerminalGeometryCommitFailed,
} from '@/contexts/workspace/presentation/renderer/components/terminalNode/terminalGeometryCoordinator'

vi.mock('@xyflow/react', () => ({
  Handle: () => null,
  Position: { Left: 'left', Right: 'right' },
}))

function Harness({
  terminal,
  onRetry,
  onInteractionStart,
  findOpen = false,
}: {
  terminal: never
  onRetry: () => void
  onInteractionStart: () => void
  findOpen?: boolean
}): React.JSX.Element {
  const fallback = useTerminalBodyClickFallback(onInteractionStart)
  return (
    <TerminalNodeFrame
      title="Terminal"
      kind="terminal"
      isSelected={false}
      isDragging={false}
      status={null}
      agentStateSource={null}
      agentHookInstallState={null}
      agentStateDegraded={false}
      lastError={null}
      sessionId="session-1"
      isTerminalHydrated
      transcriptRef={React.createRef<HTMLDivElement>()}
      sizeStyle={{ width: 520, height: 360 }}
      containerRef={React.createRef<HTMLDivElement>()}
      handleTerminalBodyPointerDownCapture={fallback.handlePointerDownCapture}
      handleTerminalBodyPointerMoveCapture={fallback.handlePointerMoveCapture}
      handleTerminalBodyPointerUp={fallback.handlePointerUp}
      consumeIgnoredTerminalBodyClick={fallback.consumeIgnoredClick}
      onInteractionStart={onInteractionStart}
      onClose={vi.fn()}
      find={{
        isOpen: findOpen,
        query: '',
        resultIndex: 0,
        resultCount: 0,
        caseSensitive: false,
        useRegex: false,
      }}
      onFindQueryChange={vi.fn()}
      onFindNext={vi.fn()}
      onFindPrevious={vi.fn()}
      onFindClose={vi.fn()}
      onFindToggleCaseSensitive={vi.fn()}
      onFindToggleUseRegex={vi.fn()}
      handleResizePointerDown={vi.fn(() => vi.fn())}
      overlay={<TerminalGeometryFeedback terminal={terminal} onRetry={onRetry} />}
    />
  )
}

function renderFailedNotice() {
  const terminal = {} as never
  act(() => markTerminalGeometryCommitFailed(terminal, beginTerminalGeometryCommit(terminal)))
  const onRetry = vi.fn()
  const onInteractionStart = vi.fn()
  const view = render(
    <Harness terminal={terminal} onRetry={onRetry} onInteractionStart={onInteractionStart} />,
  )
  return { ...view, onRetry, onInteractionStart }
}

function pointerClick(target: Element): void {
  const init = { button: 0, pointerId: 1 }
  fireEvent.pointerDown(target, init)
  fireEvent.pointerUp(target, init)
  fireEvent.click(target, { button: 0 })
}

describe('TerminalNodeFrame geometry notice overlay', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('renders the geometry notice in the overlay layer inside the body, never in the node column', () => {
    const { container } = renderFailedNotice()
    const notice = screen.getByTestId('terminal-geometry-feedback')
    const body = container.querySelector('.terminal-node__body')!
    const layer = body.querySelector(':scope > .terminal-node__overlay-layer')

    expect(layer).not.toBeNull()
    // The geometry notice is the last item of the notice stack, which sits in the layer.
    expect(notice.parentElement).toBe(layer!.querySelector(':scope > .terminal-node__notices'))
    expect(Array.from(container.querySelector('.terminal-node')!.children)).not.toContain(notice)
  })

  it('renders Find in the layer after the notice stack, which holds the geometry notice', () => {
    const terminal = {} as never
    act(() => markTerminalGeometryCommitFailed(terminal, beginTerminalGeometryCommit(terminal)))
    const { container } = render(
      <Harness terminal={terminal} onRetry={vi.fn()} onInteractionStart={vi.fn()} findOpen />,
    )
    const layer = container.querySelector('.terminal-node__overlay-layer')!

    expect(layer.parentElement).toBe(container.querySelector('.terminal-node__body'))
    expect(
      Array.from(layer.children).map(
        child =>
          child.getAttribute('data-testid') ??
          child.getAttribute('role') ??
          child.className.split(' ')[0],
      ),
    ).toEqual(['terminal-node__notices', 'terminal-find'])
    expect(layer.querySelector('.terminal-node__notices')!.lastElementChild).toBe(
      screen.getByTestId('terminal-geometry-feedback'),
    )
  })

  it('wears the shared notice classes, so it keeps their tint and opaque backing', () => {
    renderFailedNotice()
    const notice = screen.getByTestId('terminal-geometry-feedback')

    expect(notice).toHaveClass('terminal-node__recovery-issue')
    expect(notice).toHaveClass('terminal-node__geometry-feedback')
  })

  it('keeps role=status and a keyboard-reachable Retry sizing button', () => {
    renderFailedNotice()

    expect(screen.getByRole('status')).toBeVisible()
    const retry = screen.getByRole('button', { name: 'Retry sizing' })
    retry.focus()
    expect(retry).toHaveFocus()
    expect(retry.tabIndex).toBeGreaterThanOrEqual(0)
  })

  it('retries on click and nothing else: no node selection, no click fallback, no focus release', () => {
    vi.useFakeTimers()
    const { onRetry, onInteractionStart } = renderFailedNotice()
    const terminalFocus = document.createElement('div')
    terminalFocus.setAttribute('data-cove-focus-scope', 'terminal')
    terminalFocus.tabIndex = 0
    document.body.appendChild(terminalFocus)
    terminalFocus.focus()

    pointerClick(screen.getByRole('button', { name: 'Retry sizing' }))
    act(() => {
      vi.runAllTimers()
    })

    expect(onRetry).toHaveBeenCalledOnce()
    expect(onInteractionStart).not.toHaveBeenCalled()
    expect(terminalFocus).toHaveFocus()
    terminalFocus.remove()
  })

  it('does not select the node or start the body click fallback from the notice text', () => {
    vi.useFakeTimers()
    const { onInteractionStart } = renderFailedNotice()
    const text = screen.getByRole('status').querySelector('span')!
    const terminalFocus = document.createElement('div')
    terminalFocus.setAttribute('data-cove-focus-scope', 'terminal')
    terminalFocus.tabIndex = 0
    document.body.appendChild(terminalFocus)
    terminalFocus.focus()

    pointerClick(text)
    act(() => {
      vi.runAllTimers()
    })

    expect(onInteractionStart).not.toHaveBeenCalled()
    expect(terminalFocus).toHaveFocus()
    terminalFocus.remove()
  })

  it('leaves Find clicks to the frame as before: only the notice owns its clicks', () => {
    const terminal = {} as never
    act(() => markTerminalGeometryCommitFailed(terminal, beginTerminalGeometryCommit(terminal)))
    render(<Harness terminal={terminal} onRetry={vi.fn()} onInteractionStart={vi.fn()} findOpen />)
    const toggle = screen.getByTestId('terminal-find-case-sensitive')
    // Chromium focuses a button on mousedown; the frame's chrome-click rule then releases that
    // terminal-scope focus, as it does on the base.
    toggle.focus()

    pointerClick(toggle)

    expect(toggle).not.toHaveFocus()
  })
})
