import { act, renderHook } from '@testing-library/react'
import type { Terminal } from '@xterm/xterm'
import { beforeEach, describe, expect, it } from 'vitest'
import { useTerminalTestTranscriptMirror } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/useTerminalTestTranscriptMirror'

type TranscriptWindow = Window & {
  __OPENCOVE_TEST_TERMINAL_TRANSCRIPTS__?: Record<string, string>
  __OPENCOVE_TEST_READ_TERMINAL_TRANSCRIPT__?: (nodeId: string) => string
}

function fakeTerminal(lines: string[]): Terminal {
  return {
    buffer: {
      active: {
        length: lines.length,
        getLine: (index: number) => ({ translateToString: () => lines[index] ?? '' }),
      },
    },
  } as unknown as Terminal
}

function mountMirror(enabled: boolean) {
  const terminalRef: { current: Terminal | null } = { current: null }
  const props = { enabled, nodeId: 'node-1', resetKey: 'session-1', terminalRef }
  const hook = renderHook(current => useTerminalTestTranscriptMirror(current), {
    initialProps: props,
  })
  const element = document.createElement('div')
  const ref = hook.result.current.transcriptRef
  if (typeof ref === 'function') {
    ref(element)
  }
  // A new session id while the terminal already holds text, as after a reload reattach.
  terminalRef.current = fakeTerminal(['$ echo TOKEN_42', 'TOKEN_42', '$ '])
  hook.rerender({ ...props, resetKey: 'session-2' })
  act(() => {
    hook.result.current.scheduleTranscriptSync()
  })
  return { hook, element }
}

describe('terminal test transcript mirror', () => {
  beforeEach(() => {
    const debugWindow = window as TranscriptWindow
    delete debugWindow.__OPENCOVE_TEST_TERMINAL_TRANSCRIPTS__
    delete debugWindow.__OPENCOVE_TEST_READ_TERMINAL_TRANSCRIPT__
  })

  it('copies no terminal text anywhere while disabled', () => {
    const { hook, element } = mountMirror(false)

    // No element to write into: the frame renders the mirror only when it has a ref.
    expect(hook.result.current.transcriptRef).toBeNull()
    expect(element.textContent).toBe('')
    expect((window as TranscriptWindow).__OPENCOVE_TEST_TERMINAL_TRANSCRIPTS__).toBeUndefined()
    expect((window as TranscriptWindow).__OPENCOVE_TEST_READ_TERMINAL_TRANSCRIPT__).toBeUndefined()
  })

  it('mirrors the terminal text when enabled', () => {
    const { hook, element } = mountMirror(true)

    expect(typeof hook.result.current.transcriptRef).toBe('function')
    expect(element.textContent).toContain('TOKEN_42')
    expect(
      (window as TranscriptWindow).__OPENCOVE_TEST_TERMINAL_TRANSCRIPTS__?.['node-1'],
    ).toContain('TOKEN_42')
  })
})
