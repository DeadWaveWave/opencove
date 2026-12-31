import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { TerminalNodeFrame } from '@/contexts/workspace/presentation/renderer/components/terminalNode/TerminalNodeFrame'

vi.mock('@xyflow/react', () => ({
  Handle: () => null,
  Position: { Left: 'left', Right: 'right' },
}))

describe('TerminalNodeFrame recovery issue', () => {
  it('presents an actionable transient writer-lock message for an agent node', () => {
    const onReloadSession = vi.fn(async () => undefined)
    render(
      <TerminalNodeFrame
        title="Agent"
        kind="agent"
        isSelected={false}
        isDragging={false}
        status="standby"
        agentStateSource={null}
        agentHookInstallState={null}
        agentStateDegraded={false}
        lastError={null}
        recoveryIssue="codex_writer_locked"
        sessionId="fallback-shell"
        isTerminalHydrated={true}
        transcriptRef={React.createRef<HTMLDivElement>()}
        sizeStyle={{ width: 520, height: 360 }}
        containerRef={React.createRef<HTMLDivElement>()}
        handleTerminalBodyPointerDownCapture={vi.fn()}
        handleTerminalBodyPointerMoveCapture={vi.fn()}
        handleTerminalBodyPointerUp={vi.fn()}
        consumeIgnoredTerminalBodyClick={vi.fn(() => false)}
        onClose={vi.fn()}
        onReloadSession={onReloadSession}
        find={{
          isOpen: false,
          query: '',
          resultIndex: -1,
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
      />,
    )

    expect(screen.getByRole('status')).toHaveTextContent(/another writer|另一个写入进程/i)
    fireEvent.click(screen.getByRole('button', { name: /retry|重试/i }))
    expect(onReloadSession).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Agent resume failed')).not.toBeInTheDocument()
  })

  it('presents the unresolved original worker without rewriting a terminal node', () => {
    render(
      <TerminalNodeFrame
        title="Remote terminal"
        kind="terminal"
        isSelected={false}
        isDragging={false}
        status={null}
        agentStateSource={null}
        agentHookInstallState={null}
        agentStateDegraded={false}
        lastError={null}
        recoveryIssue="remote_worker_unavailable"
        sessionId=""
        isTerminalHydrated={false}
        transcriptRef={React.createRef<HTMLDivElement>()}
        sizeStyle={{ width: 520, height: 360 }}
        containerRef={React.createRef<HTMLDivElement>()}
        handleTerminalBodyPointerDownCapture={vi.fn()}
        handleTerminalBodyPointerMoveCapture={vi.fn()}
        handleTerminalBodyPointerUp={vi.fn()}
        consumeIgnoredTerminalBodyClick={vi.fn(() => false)}
        onClose={vi.fn()}
        find={{
          isOpen: false,
          query: '',
          resultIndex: -1,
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
      />,
    )

    expect(screen.getByRole('status')).toHaveTextContent(/original remote worker|原远程 Worker/i)
    expect(screen.queryByRole('button', { name: /retry|重试/i })).not.toBeInTheDocument()
  })

  // N3 (L10): the Worker is fine, its mount does not hold the Space's folder; reconnecting cannot help.
  it.each([
    [
      'terminal',
      'space_outside_worker_mount',
      "This Space's folder is outside the Worker's mounted folder, so terminals and agents can't start in it. Add a mount for it on the Worker, or move the Space into a mounted folder.",
    ],
    [
      'agent',
      'space_outside_worker_mount',
      "This Space's folder is outside the Worker's mounted folder, so terminals and agents can't start in it. Add a mount for it on the Worker, or move the Space into a mounted folder.",
    ],
    [
      'terminal',
      'directory_outside_worker_mount',
      "This folder is outside the Worker's mounted folder, so terminals and agents can't start in it here. Start a new window, or add the folder to the project as a location, and move this one out if it is in a Space.",
    ],
  ] as const)(
    'presents the outside-mount sentence for a %s node with %s and no retry',
    (kind, recoveryIssue, sentence) => {
      const onReloadSession = vi.fn(async () => undefined)
      render(
        <TerminalNodeFrame
          title="Remote window"
          kind={kind}
          isSelected={false}
          isDragging={false}
          status={null}
          agentStateSource={null}
          agentHookInstallState={null}
          agentStateDegraded={false}
          lastError={null}
          recoveryIssue={recoveryIssue}
          sessionId=""
          isTerminalHydrated={false}
          transcriptRef={React.createRef<HTMLDivElement>()}
          sizeStyle={{ width: 520, height: 360 }}
          containerRef={React.createRef<HTMLDivElement>()}
          handleTerminalBodyPointerDownCapture={vi.fn()}
          handleTerminalBodyPointerMoveCapture={vi.fn()}
          handleTerminalBodyPointerUp={vi.fn()}
          consumeIgnoredTerminalBodyClick={vi.fn(() => false)}
          onClose={vi.fn()}
          onReloadSession={onReloadSession}
          onRetryPreparation={onReloadSession}
          find={{
            isOpen: false,
            query: '',
            resultIndex: -1,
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
        />,
      )

      expect(screen.getByRole('status')).toHaveTextContent(sentence)
      expect(screen.queryByRole('button', { name: /retry|重试/i })).not.toBeInTheDocument()
      expect(screen.queryByText(/original remote worker|原远程 Worker/i)).not.toBeInTheDocument()
    },
  )
})
