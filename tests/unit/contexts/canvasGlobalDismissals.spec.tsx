import React, { useRef } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useWorkspaceCanvasGlobalDismissals } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useGlobalDismissals'

const clear = vi.fn()

function Canvas({ hasSelection }: { hasSelection: boolean }): React.JSX.Element {
  const canvasRef = useRef<HTMLDivElement | null>(null)
  useWorkspaceCanvasGlobalDismissals({ canvasRef, hasSelection, clearNodeSelection: clear })
  return (
    <div ref={canvasRef}>
      <div className="terminal-node__terminal" data-testid="terminal" />
      <div data-testid="header" />
    </div>
  )
}

describe('a click into the content of a window', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    clear.mockClear()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const click = (testId: string) => {
    fireEvent.click(screen.getByTestId(testId))
    vi.runAllTimers()
  }

  it('ends the selection, whatever is selected, and a click elsewhere does not', () => {
    render(<Canvas hasSelection />)
    click('header')
    expect(clear).not.toHaveBeenCalled()
    click('terminal')
    expect(clear).toHaveBeenCalledTimes(1)
  })

  it('does nothing without a selection', () => {
    render(<Canvas hasSelection={false} />)
    click('terminal')
    expect(clear).not.toHaveBeenCalled()
  })
})
