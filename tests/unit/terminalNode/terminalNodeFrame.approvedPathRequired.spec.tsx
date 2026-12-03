import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { TerminalNodeFrame } from '@/contexts/workspace/presentation/renderer/components/terminalNode/TerminalNodeFrame'

vi.mock('@xyflow/react', () => ({
  Handle: () => null,
  Position: { Left: 'left', Right: 'right' },
}))

// #427: a terminal whose folder is not approved never stays a silent blank. It says so and offers
// the human-only approval and a retry; the same issue is shown for an agent window.
function renderFrame(
  kind: 'terminal' | 'agent',
  handlers: { onApproveFolder?: () => Promise<void>; onRetryPreparation?: () => Promise<void> },
  extra: {
    recoveryIssue?: 'approved_path_required' | null
    lastError?: string | null
    approvalFolder?: string | null
  } = {},
) {
  return render(
    <TerminalNodeFrame
      title="Shell"
      kind={kind}
      isSelected={false}
      isDragging={false}
      status={null}
      agentStateSource={null}
      agentHookInstallState={null}
      agentStateDegraded={false}
      lastError={extra.lastError ?? null}
      recoveryIssue={
        extra.recoveryIssue === undefined ? 'approved_path_required' : extra.recoveryIssue
      }
      approvalFolder={extra.approvalFolder === undefined ? '/repo/new-root' : extra.approvalFolder}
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
      onApproveFolder={handlers.onApproveFolder}
      onRetryPreparation={handlers.onRetryPreparation}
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
}

describe('TerminalNodeFrame approved-path issue', () => {
  it('shows the message with Approve folder and Retry for a plain terminal', () => {
    const onApproveFolder = vi.fn(async () => undefined)
    const onRetryPreparation = vi.fn(async () => undefined)
    renderFrame('terminal', { onApproveFolder, onRetryPreparation })

    expect(screen.getByRole('status')).toHaveTextContent(/not approved|尚未获批准/i)
    fireEvent.click(screen.getByRole('button', { name: /approve folder|批准文件夹/i }))
    expect(onApproveFolder).toHaveBeenCalledTimes(1)
    expect(onRetryPreparation).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /^(retry|重试)$/i }))
    expect(onRetryPreparation).toHaveBeenCalledTimes(1)
  })

  it('shows the same issue for an agent window', () => {
    renderFrame('agent', {
      onApproveFolder: vi.fn(async () => undefined),
      onRetryPreparation: vi.fn(async () => undefined),
    })

    expect(screen.getByRole('status')).toHaveTextContent(/not approved|尚未获批准/i)
    expect(screen.getByRole('button', { name: /approve folder|批准文件夹/i })).toBeInTheDocument()
  })

  it('still explains the state when no action is wired', () => {
    renderFrame('terminal', {})

    expect(screen.getByRole('status')).toHaveTextContent(/not approved|尚未获批准/i)
    expect(screen.queryByRole('button', { name: /approve folder|批准文件夹/i })).toBeNull()
  })

  it('names the folder that Approve folder approves', () => {
    renderFrame('terminal', { onApproveFolder: vi.fn(async () => undefined) })

    expect(screen.getByRole('status')).toHaveTextContent('/repo/new-root')
  })

  it('shows why an approval failed, and clears it once an approval works', async () => {
    const onApproveFolder = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('The approval was refused'))
      .mockResolvedValueOnce(undefined)
    renderFrame('terminal', { onApproveFolder })

    fireEvent.click(screen.getByRole('button', { name: /approve folder|批准文件夹/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The approval was refused')

    fireEvent.click(screen.getByRole('button', { name: /approve folder|批准文件夹/i }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('shows why a retry failed', async () => {
    renderFrame('terminal', {
      onRetryPreparation: vi.fn(async () => {
        throw new Error('The Worker is not reachable')
      }),
    })

    fireEvent.click(screen.getByRole('button', { name: /^(retry|重试)$/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent('The Worker is not reachable')
  })

  it('shows another launch failure on a plain terminal, with Retry and without Approve folder', () => {
    const onRetryPreparation = vi.fn(async () => undefined)
    renderFrame(
      'terminal',
      { onRetryPreparation },
      { recoveryIssue: null, lastError: 'Terminal launch failed' },
    )

    expect(screen.getByText('Terminal launch failed')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /approve folder|批准文件夹/i })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^(retry|重试)$/i }))
    expect(onRetryPreparation).toHaveBeenCalledTimes(1)
  })
})
