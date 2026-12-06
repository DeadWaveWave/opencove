import React from 'react'
import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { TerminalNodeFrame } from '@/contexts/workspace/presentation/renderer/components/terminalNode/TerminalNodeFrame'

vi.mock('@xyflow/react', () => ({
  Handle: () => null,
  Position: { Left: 'left', Right: 'right' },
}))

function renderFrame(transcriptRef: React.Ref<HTMLDivElement>) {
  const props = {
    title: 'Terminal',
    kind: 'terminal' as const,
    terminalThemeMode: 'sync-with-ui' as const,
    isSelected: false,
    isDragging: false,
    status: null,
    lastError: null,
    sessionId: 'session-1',
    isTerminalHydrated: true,
    transcriptRef,
    sizeStyle: { width: 520, height: 360 },
    containerRef: React.createRef<HTMLDivElement>(),
    handleTerminalBodyPointerDownCapture: vi.fn(),
    handleTerminalBodyPointerMoveCapture: vi.fn(),
    handleTerminalBodyPointerUp: vi.fn(),
    consumeIgnoredTerminalBodyClick: vi.fn(() => false),
    onClose: vi.fn(),
    find: {
      isOpen: false,
      query: 'alpha',
      resultIndex: 1,
      resultCount: 3,
      caseSensitive: false,
      useRegex: false,
    },
    onFindQueryChange: vi.fn(),
    onFindNext: vi.fn(),
    onFindPrevious: vi.fn(),
    onFindClose: vi.fn(),
    onFindToggleCaseSensitive: vi.fn(),
    onFindToggleUseRegex: vi.fn(),
    handleResizePointerDown: vi.fn(() => vi.fn()),
  }
  return { props, ...render(<TerminalNodeFrame {...props} />) }
}

describe('TerminalNodeFrame transcript mirror', () => {
  it('renders the test transcript mirror only when it has a ref', () => {
    expect(
      renderFrame(React.createRef<HTMLDivElement>()).container.querySelector(
        '.terminal-node__transcript',
      ),
    ).not.toBeNull()
    // A disabled mirror has no element, so no terminal text can be copied into the page.
    expect(renderFrame(null).container.querySelector('.terminal-node__transcript')).toBeNull()
  })
})
