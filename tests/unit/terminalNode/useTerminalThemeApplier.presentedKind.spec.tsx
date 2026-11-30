import React, { useEffect, useRef } from 'react'
import { act, render } from '@testing-library/react'
import type { Terminal } from '@xterm/xterm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useTerminalThemeApplier } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/useTerminalThemeApplier'

const SHELL_PLATE = '#0e2a1a'
const AI_PLATE = '#2a1240'

/** Mirrors TerminalNode: the frame's kind class and the hook's presented kind change together. */
function KindHarness({
  presentedKind,
  terminal,
}: {
  presentedKind: 'terminal' | 'agent'
  terminal: Terminal
}) {
  const terminalRef = useRef<Terminal | null>(terminal)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const applyTheme = useTerminalThemeApplier({
    terminalRef,
    containerRef,
    terminalLifecycleKey: 'session-1',
    presentedKind,
  })

  // The runtime session applies the theme once its terminal opens; it never re-applies on its own.
  useEffect(() => {
    applyTheme()
  }, [applyTheme])

  return (
    <>
      <style>{`
        .terminal-node {
          --cove-terminal-background: ${SHELL_PLATE};
          --cove-terminal-foreground: #d6e4ff;
          --cove-terminal-cursor: #d6e4ff;
          --cove-terminal-selection: rgba(94, 156, 255, 0.3);
        }
        .terminal-node.terminal-node--agent {
          --cove-terminal-background: ${AI_PLATE};
        }
      `}</style>
      <div
        className={
          presentedKind === 'agent' ? 'terminal-node terminal-node--agent' : 'terminal-node'
        }
      >
        <div ref={containerRef} className="terminal-node__terminal" />
      </div>
    </>
  )
}

describe('useTerminalThemeApplier presented kind', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('re-resolves the colour when a live terminal starts and stops presenting as an Agent', () => {
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
      frames.push(callback)
      return frames.length
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined)
    const runFrames = () => {
      while (frames.length > 0) {
        const callback = frames.shift()!
        act(() => callback(performance.now()))
      }
    }
    document.documentElement.dataset.coveTheme = 'dark'
    document.documentElement.dataset.coveThemeId = 'dark'
    const terminal = {
      rows: 24,
      options: { theme: { background: SHELL_PLATE, foreground: '#d6e4ff' } },
      refresh: vi.fn(),
    } as unknown as Terminal
    const readBackground = () =>
      (terminal.options.theme as { background?: string } | undefined)?.background
    const readPublished = (view: ReturnType<typeof render>) =>
      (view.container.querySelector('.terminal-node') as HTMLElement).style.getPropertyValue(
        '--cove-terminal-background',
      )

    const view = render(<KindHarness presentedKind="terminal" terminal={terminal} />)
    runFrames()
    expect(readBackground()).toBe(SHELL_PLATE)
    expect(readPublished(view)).toBe(SHELL_PLATE)

    // The same xterm keeps running; only the window's presentation changes.
    view.rerender(<KindHarness presentedKind="agent" terminal={terminal} />)
    runFrames()
    expect(readBackground()).toBe(AI_PLATE)
    expect(readPublished(view)).toBe(AI_PLATE)

    view.rerender(<KindHarness presentedKind="terminal" terminal={terminal} />)
    runFrames()
    expect(readBackground()).toBe(SHELL_PLATE)
    expect(readPublished(view)).toBe(SHELL_PLATE)
  })
})
