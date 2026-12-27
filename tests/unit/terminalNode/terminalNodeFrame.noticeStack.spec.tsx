import React, { act } from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { scanStylesheets } from '../../support/stylesheetScan'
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

// #899: nothing between the title bar and the body. Every notice floats in one overlay stack, so
// the box xterm fits into never depends on which notices exist.

type RecoveryIssue =
  | 'codex_writer_locked'
  | 'remote_worker_unavailable'
  | 'space_outside_worker_mount'
  | 'approved_path_required'
  | null

interface FrameOptions {
  kind?: 'terminal' | 'agent'
  lastError?: string | null
  recoveryIssue?: RecoveryIssue
  sessionId?: string
  findOpen?: boolean
  geometryFailed?: boolean
  hydrated?: boolean
  directoryMismatch?: { executionDirectory: string; expectedDirectory: string } | null
  onApproveFolder?: () => Promise<void>
  onRetryPreparation?: () => Promise<void>
  onReloadSession?: () => Promise<void>
  onInteractionStart?: () => void
}

function Harness(options: FrameOptions & { terminal: never }): React.JSX.Element {
  const onInteractionStart = options.onInteractionStart ?? vi.fn()
  const fallback = useTerminalBodyClickFallback(onInteractionStart)
  return (
    <TerminalNodeFrame
      title="Terminal"
      kind={options.kind ?? 'terminal'}
      isSelected={false}
      isDragging={false}
      status={null}
      agentStateSource={null}
      agentHookInstallState={null}
      agentStateDegraded={false}
      directoryMismatch={options.directoryMismatch}
      lastError={options.lastError ?? null}
      recoveryIssue={options.recoveryIssue ?? null}
      approvalFolder="/repo/new-root"
      sessionId={options.sessionId ?? ''}
      isTerminalHydrated={options.hydrated ?? true}
      transcriptRef={React.createRef<HTMLDivElement>()}
      sizeStyle={{ width: 520, height: 360 }}
      containerRef={React.createRef<HTMLDivElement>()}
      handleTerminalBodyPointerDownCapture={fallback.handlePointerDownCapture}
      handleTerminalBodyPointerMoveCapture={fallback.handlePointerMoveCapture}
      handleTerminalBodyPointerUp={fallback.handlePointerUp}
      consumeIgnoredTerminalBodyClick={fallback.consumeIgnoredClick}
      onInteractionStart={onInteractionStart}
      onClose={vi.fn()}
      onReloadSession={options.onReloadSession}
      onApproveFolder={options.onApproveFolder}
      onRetryPreparation={options.onRetryPreparation}
      find={{
        isOpen: options.findOpen ?? false,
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
      overlay={
        options.geometryFailed ? (
          <TerminalGeometryFeedback terminal={options.terminal} onRetry={vi.fn()} />
        ) : null
      }
    />
  )
}

function renderFrame(options: FrameOptions = {}) {
  const terminal = {} as never
  if (options.geometryFailed) {
    act(() => markTerminalGeometryCommitFailed(terminal, beginTerminalGeometryCommit(terminal)))
  }
  const view = render(<Harness {...options} terminal={terminal} />)
  const node = view.container.querySelector('.terminal-node') as HTMLElement
  return {
    ...view,
    node,
    body: node.querySelector(':scope > .terminal-node__body') as HTMLElement,
    notices: node.querySelector('.terminal-node__notices') as HTMLElement | null,
    layer: node.querySelector('.terminal-node__overlay-layer') as HTMLElement,
  }
}

function pointerClick(target: Element): void {
  const init = { button: 0, pointerId: 1 }
  fireEvent.pointerDown(target, init)
  fireEvent.pointerUp(target, init)
  fireEvent.click(target, { button: 0 })
}

const everyNotice: FrameOptions = {
  kind: 'agent',
  sessionId: 'fallback-shell',
  lastError: 'Agent resume failed',
  recoveryIssue: 'approved_path_required',
  findOpen: true,
  geometryFailed: true,
  onApproveFolder: async () => {
    throw new Error('The approval was refused')
  },
}

function expectOnlyTitleBarAndBodyInFlow(
  { node, body }: { node: HTMLElement; body: HTMLElement },
  minimumFloating: number,
): void {
  const title = node.querySelector('[data-cove-part="window-header"]')

  const scan = scanStylesheets()
  // The scan read the whole of src/, not a hand-picked list.
  expect(scan.sheetCount).toBeGreaterThan(100)

  // In flow by construction: the title bar and the body (its terminal container fills it).
  const columnChildren = Array.from(node.children)
  const bodyChildren = Array.from(body.children)
  const floating = [
    ...columnChildren.filter(child => child !== title && child !== body),
    ...bodyChildren.filter(child => !child.classList.contains('terminal-node__terminal')),
  ]
  expect(floating.length).toBeGreaterThanOrEqual(minimumFloating)

  for (const child of floating) {
    const label = `${child.tagName.toLowerCase()}.${Array.from(child.classList).join('.')}`
    const classes = Array.from(child.classList)
    const targeting = scan.rulesTargeting(classes)
    const positions = targeting.flatMap(rule => {
      const position = rule.declarations.get('position')
      return position ? [position] : []
    })
    const displayNone = targeting.some(rule => rule.declarations.get('display') === 'none')

    // No rule anywhere (any sheet, any modifier class, any nesting) may put it back in flow...
    expect(
      positions.filter(position => position !== 'absolute' && position !== 'fixed'),
      `${label} is put in flow by a rule`,
    ).toEqual([])
    // ...and something must take it out of flow.
    expect(
      positions.length > 0 || displayNone,
      `${label} has no rule that takes it out of flow`,
    ).toBe(true)
  }
}

describe('TerminalNodeFrame notice stack', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('F1: the only in-flow children of the window are the title bar and the body', async () => {
    const view = renderFrame(everyNotice)
    fireEvent.click(screen.getByRole('button', { name: /approve folder|批准文件夹/i }))
    // Every notice at once, the action error included.
    expect(await screen.findByRole('alert')).toHaveTextContent('The approval was refused')

    expectOnlyTitleBarAndBodyInFlow(view, 3)
  })

  it('F1: the recovering status floats too', () => {
    const view = renderFrame({ kind: 'agent', sessionId: 'live', hydrated: false })
    expect(view.body.querySelector('.terminal-node__recovering')).not.toBeNull()

    expectOnlyTitleBarAndBodyInFlow(view, 2)
  })

  it('F2: the stack runs agent error, recovery, action error, geometry notice; Find is after it', async () => {
    const { layer, notices } = renderFrame(everyNotice)
    fireEvent.click(screen.getByRole('button', { name: /approve folder|批准文件夹/i }))
    await screen.findByRole('alert')

    expect(notices).not.toBeNull()
    expect(
      Array.from(notices!.children).map(
        child => child.getAttribute('data-testid') ?? child.getAttribute('role') ?? child.className,
      ),
    ).toEqual(['terminal-node-agent-error', 'status', 'alert', 'terminal-geometry-feedback'])
    expect(Array.from(layer.children).map(child => child.className.split(' ')[0])).toEqual([
      'terminal-node__notices',
      'terminal-node__find',
    ])
  })

  const noticeCases: Array<{
    name: string
    options: FrameOptions
    text: RegExp | string
    role: string | null
    buttons: RegExp[]
  }> = [
    {
      name: 'agent error',
      options: { kind: 'agent', sessionId: 'live', lastError: 'Agent resume failed' },
      text: 'Agent resume failed',
      role: null,
      buttons: [],
    },
    {
      name: 'writer lock',
      options: {
        kind: 'agent',
        sessionId: 'fallback-shell',
        recoveryIssue: 'codex_writer_locked',
        onReloadSession: async () => undefined,
      },
      text: /another writer|另一个写入进程/i,
      role: 'status',
      buttons: [/retry|重试/i],
    },
    {
      name: 'remote worker',
      options: {
        kind: 'agent',
        recoveryIssue: 'remote_worker_unavailable',
        onReloadSession: async () => undefined,
      },
      text: /worker/i,
      role: 'status',
      buttons: [/retry|重试/i],
    },
    {
      name: 'space outside the worker mount',
      options: { recoveryIssue: 'space_outside_worker_mount' },
      text: /mount|挂载/i,
      role: 'status',
      buttons: [],
    },
    {
      name: 'approval prompt',
      options: {
        recoveryIssue: 'approved_path_required',
        onApproveFolder: async () => undefined,
        onRetryPreparation: async () => undefined,
      },
      text: /\/repo\/new-root/,
      role: 'status',
      buttons: [/approve folder|批准文件夹/i, /^(retry|重试)$/i],
    },
    {
      name: 'launch failure',
      options: { lastError: 'Terminal launch failed', onRetryPreparation: async () => undefined },
      text: 'Terminal launch failed',
      role: 'status',
      buttons: [/^(retry|重试)$/i],
    },
  ]

  it.each(noticeCases)(
    'F3: the $name notice floats in the stack and the body is not remounted for it',
    ({ options, text, role, buttons }) => {
      const { node, body, notices } = renderFrame(options)
      const notice = screen
        .getByText(text)
        .closest('.terminal-node__error, .terminal-node__recovery-issue')!

      expect(notices).not.toBeNull()
      expect(notice.parentElement).toBe(notices)
      expect(Array.from(node.children)).not.toContain(notice)
      expect(notice.getAttribute('role')).toBe(role)
      for (const name of buttons) {
        expect(screen.getByRole('button', { name })).toBeInTheDocument()
      }
      expect(body.parentElement).toBe(node)
      expect(body.querySelector('.terminal-node__terminal')).not.toBeNull()
      expect(body.getAttribute('style')).toBeNull()
      expect(body.querySelector('.terminal-node__terminal')!.getAttribute('style')).toBeNull()
    },
  )

  it('F3: a notice appearing and going away leaves the body and the terminal container in place', () => {
    const terminal = {} as never
    const { container, rerender } = render(<Harness terminal={terminal} />)
    const body = container.querySelector('.terminal-node__body')
    const xtermHost = container.querySelector('.terminal-node__terminal')

    rerender(<Harness terminal={terminal} lastError="Terminal launch failed" />)
    expect(screen.getByText('Terminal launch failed')).toBeInTheDocument()
    expect(container.querySelector('.terminal-node__body')).toBe(body)
    expect(container.querySelector('.terminal-node__terminal')).toBe(xtermHost)

    rerender(<Harness terminal={terminal} />)
    expect(container.querySelector('.terminal-node__body')).toBe(body)
    expect(container.querySelector('.terminal-node__terminal')).toBe(xtermHost)
  })

  it('F3: the action error floats in the stack with role=alert', async () => {
    const { node, notices } = renderFrame({
      recoveryIssue: 'approved_path_required',
      onApproveFolder: async () => {
        throw new Error('The approval was refused')
      },
    })
    fireEvent.click(screen.getByRole('button', { name: /approve folder|批准文件夹/i }))
    const alert = await screen.findByRole('alert')

    expect(alert.parentElement).toBe(notices)
    expect(Array.from(node.children)).not.toContain(alert)
  })

  it('F4: a click on a moved notice keeps main behaviour: text selects the node and releases the terminal, a button runs and does not', () => {
    vi.useFakeTimers()
    const onInteractionStart = vi.fn()
    const onRetryPreparation = vi.fn(async () => undefined)
    renderFrame({ lastError: 'Terminal launch failed', onRetryPreparation, onInteractionStart })
    const terminalFocus = document.createElement('div')
    terminalFocus.setAttribute('data-cove-focus-scope', 'terminal')
    terminalFocus.tabIndex = 0
    document.body.appendChild(terminalFocus)
    terminalFocus.focus()

    pointerClick(screen.getByText('Terminal launch failed'))
    act(() => {
      vi.runAllTimers()
    })
    expect(onInteractionStart).toHaveBeenCalledWith(
      expect.objectContaining({ selectNode: true, normalizeViewport: false }),
    )
    expect(terminalFocus).not.toHaveFocus()

    onInteractionStart.mockClear()
    terminalFocus.focus()
    pointerClick(screen.getByRole('button', { name: /^(retry|重试)$/i }))
    act(() => {
      vi.runAllTimers()
    })
    expect(onRetryPreparation).toHaveBeenCalledOnce()
    expect(onInteractionStart).not.toHaveBeenCalled()
    expect(terminalFocus).not.toHaveFocus()
    terminalFocus.remove()
  })

  it('F6: the layer precedes the terminal, so Tab reaches a notice button before the terminal', () => {
    const { body, layer } = renderFrame({
      recoveryIssue: 'approved_path_required',
      onApproveFolder: async () => undefined,
      geometryFailed: true,
    })
    const terminal = body.querySelector('.terminal-node__terminal')!

    expect(layer.compareDocumentPosition(terminal) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const retrySizing = screen.getByRole('button', { name: 'Retry sizing' })
    expect(
      retrySizing.compareDocumentPosition(terminal) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('F7: roles are unchanged and the wrapper adds none', async () => {
    const { notices } = renderFrame(everyNotice)
    fireEvent.click(screen.getByRole('button', { name: /approve folder|批准文件夹/i }))
    await screen.findByRole('alert')

    expect(notices!.getAttribute('role')).toBeNull()
    expect(notices!.getAttribute('aria-label')).toBeNull()
    expect(within(notices!).getAllByRole('status')).toHaveLength(2)
    expect(screen.getByRole('alert')).toBeVisible()
    expect(screen.getByRole('search')).toBeVisible()
  })

  it('F8: Find still opens with its input focused while notices are showing', async () => {
    renderFrame({ ...everyNotice, onApproveFolder: async () => undefined })

    await waitFor(() => expect(screen.getByTestId('terminal-find-input')).toHaveFocus())
  })

  it('F9: the directory mismatch badge stays in the title bar', () => {
    const { node } = renderFrame({
      kind: 'agent',
      sessionId: 'live',
      directoryMismatch: { executionDirectory: '/a', expectedDirectory: '/b' },
    })
    const badge = node.querySelector('.terminal-node__badge--warning')!
    const header = node.querySelector('[data-cove-part="window-header"]')!

    expect(header.contains(badge)).toBe(true)
    expect(Array.from(node.children)).not.toContain(badge)
  })

  it('F11: a wheel over the stack never reaches the canvas, which would zoom it', () => {
    const terminal = {} as never
    const onCanvasWheel = vi.fn()
    const { container } = render(
      <div className="workspace-canvas" data-canvas-input-mode="mouse" onWheel={onCanvasWheel}>
        <Harness terminal={terminal} lastError="Terminal launch failed" />
      </div>,
    )

    expect(container.querySelector('.terminal-node')!.classList.contains('nowheel')).toBe(true)
    fireEvent.wheel(container.querySelector('.terminal-node__recovery-issue')!, { deltaY: 40 })

    expect(onCanvasWheel).not.toHaveBeenCalled()
  })

  it('F10: nothing is in the stack when there is nothing to say', () => {
    const { notices } = renderFrame({})

    expect(notices === null || notices.children.length === 0).toBe(true)
  })
})
