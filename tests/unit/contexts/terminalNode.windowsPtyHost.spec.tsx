import React from 'react'
import { waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  installTerminalThemePtyApiMock as installPtyApiMock,
  installTerminalThemeResizeObserverMock as installResizeObserverMock,
} from './terminalNode.theme.testHarness'
import { renderWithCanvasStore as render } from '../../support/canvasStoreTestHarness'

const OLD_CONPTY = { backend: 'conpty', buildNumber: 19045 } as const

function hostSnapshot(windowsPty?: typeof OLD_CONPTY | null) {
  return {
    sessionId: 'session-host',
    epoch: 1,
    appliedSeq: 1,
    presentationRevision: 1,
    cols: 80,
    rows: 24,
    bufferKind: 'normal' as const,
    cursor: { x: 0, y: 0 },
    title: null,
    serializedScreen: '',
    ...(windowsPty !== undefined ? { windowsPty } : {}),
  }
}

async function mountTerminal(options: {
  clientWindowsPty: typeof OLD_CONPTY | null
  host?: typeof OLD_CONPTY | null
}) {
  installResizeObserverMock()
  installPtyApiMock()
  window.opencoveApi.meta.windowsPty = options.clientWindowsPty
  const attach = vi.fn(async () => undefined)
  Object.assign(window.opencoveApi.pty, {
    attach,
    presentationSnapshot: vi.fn(async () => hostSnapshot(options.host)),
  })

  const { TerminalNode } =
    await import('../../../src/contexts/workspace/presentation/renderer/components/TerminalNode')
  render(
    <TerminalNode
      nodeId="node-host"
      sessionId="session-host"
      title="t"
      kind="terminal"
      status={null}
      lastError={null}
      position={{ x: 0, y: 0 }}
      width={520}
      height={360}
      terminalFontSize={13}
      scrollback={null}
      onClose={() => undefined}
      onResize={() => undefined}
    />,
  )
  const { __getLastTerminal } = await import('@xterm/xterm')
  return { attach, terminal: () => __getLastTerminal() }
}

describe('TerminalNode windowsPty comes from the PTY host', () => {
  beforeAll(async () => {
    await import('../../../src/contexts/workspace/presentation/renderer/components/TerminalNode')
  })

  beforeEach(() => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback =>
      window.setTimeout(() => callback(performance.now()), 0),
    )
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(handle => {
      window.clearTimeout(handle)
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('adopts the host ConPTY on a client whose own meta has none', async () => {
    const { attach, terminal } = await mountTerminal({ clientWindowsPty: null, host: OLD_CONPTY })

    await waitFor(() => {
      expect(attach).toHaveBeenCalled()
      expect(terminal()?.options.windowsPty).toEqual(OLD_CONPTY)
    })
  })

  it('drops the client ConPTY when the host reports none', async () => {
    const { attach, terminal } = await mountTerminal({ clientWindowsPty: OLD_CONPTY, host: null })

    await waitFor(() => {
      expect(attach).toHaveBeenCalled()
      expect(terminal()?.options.windowsPty?.backend).toBeUndefined()
    })
  })

  it('keeps the client value when the host does not answer', async () => {
    const { attach, terminal } = await mountTerminal({ clientWindowsPty: OLD_CONPTY })

    await waitFor(() => {
      expect(attach).toHaveBeenCalled()
    })
    expect(terminal()?.options.windowsPty).toEqual(OLD_CONPTY)
  })
})
