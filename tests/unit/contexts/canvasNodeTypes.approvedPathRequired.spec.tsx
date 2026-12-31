import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { translate } from '@app/renderer/i18n'
import type { TerminalNodeProps } from '../../../src/contexts/workspace/presentation/renderer/components/TerminalNode.types'
import { NodeCommandsProvider, withTerminalCommands } from '../../support/nodeCommandsFixture'
import { WorkspaceCanvasTerminalNodeType } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/nodeTypes.terminal'
import { TerminalNodeNotices } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/TerminalNodeNotices'
import { createAppError } from '../../../src/shared/errors/appError'
import type { TerminalNodeData } from '../../../src/contexts/workspace/presentation/renderer/types'

// #427: the terminal body hands its window Approve folder and Retry only while the node waits for
// approval, and they reach the recovery port with the node's id.

vi.mock('@xyflow/react', () => ({
  useStore: (selector: (state: unknown) => unknown) => selector({ nodes: [] }),
  useStoreApi: () => ({ getState: () => ({ nodes: [] }) }),
}))
const captured = vi.hoisted(() => ({ props: null as null | TerminalNodeProps }))
vi.mock('../../../src/contexts/workspace/presentation/renderer/components/TerminalNode', () => ({
  TerminalNode: (props: TerminalNodeProps) => {
    captured.props = props
    return null
  },
}))

const data = (patch: Partial<TerminalNodeData>): TerminalNodeData => ({
  sessionId: '',
  title: 'Terminal',
  width: 520,
  height: 400,
  kind: 'terminal',
  status: null,
  startedAt: null,
  endedAt: null,
  exitCode: null,
  lastError: null,
  scrollback: null,
  agent: null,
  task: null,
  note: null,
  image: null,
  document: null,
  website: null,
  ...patch,
})

function renderBody(nodeData: TerminalNodeData) {
  const spies = {
    retryPreparation: vi.fn(async () => undefined),
    reloadAgentSession: vi.fn(async () => undefined),
    startNewAgentSession: vi.fn(async () => undefined),
    approveFolder: vi.fn(async () => undefined),
  }
  render(
    <NodeCommandsProvider commands={withTerminalCommands(spies)}>
      <WorkspaceCanvasTerminalNodeType
        id="t-1"
        data={nodeData}
        terminalFontSize={14}
        terminalFontFamily={null}
        terminalDisplayCalibration={null}
        terminalTransparentBackground={false}
      />
    </NodeCommandsProvider>,
  )
  return { spies, props: captured.props! }
}

const agent = {
  provider: 'codex' as const,
  prompt: '',
  model: null,
  effectiveModel: null,
  launchMode: 'new' as const,
  resumeSessionId: null,
  resumeSessionIdVerified: false,
  executionDirectory: '/repo',
  expectedDirectory: '/repo',
  directoryMode: 'workspace' as const,
  customDirectory: null,
  shouldCreateDirectory: false,
  taskId: null,
}

describe('terminal body approved-path actions', () => {
  it('names the folder and hands Approve folder and Retry to the terminal commands with the node id', async () => {
    const { spies, props } = renderBody(
      data({ recoveryIssue: 'approved_path_required', executionDirectory: '/repo/new-root' }),
    )

    expect(props.approvalFolder).toBe('/repo/new-root')
    await props.onApproveFolder?.()
    await props.onRetryPreparation?.()

    expect(spies.approveFolder).toHaveBeenCalledWith('t-1', '/repo/new-root')
    expect(spies.retryPreparation).toHaveBeenCalledWith('t-1')
  })

  it('lets a refused approval reach the window, which shows it', async () => {
    const { props } = renderBody(
      data({ recoveryIssue: 'approved_path_required', executionDirectory: '/repo/new-root' }),
    )
    const failing = renderBody(
      data({ recoveryIssue: 'approved_path_required', executionDirectory: '/repo/new-root' }),
    )
    failing.spies.approveFolder.mockRejectedValueOnce(new Error('denied'))

    await expect(failing.props.onApproveFolder?.()).rejects.toThrow('denied')
    expect(props.onApproveFolder).toBeTypeOf('function')
  })

  it('offers no Approve folder when the window names no folder', () => {
    const { props } = renderBody(data({ recoveryIssue: 'approved_path_required' }))

    expect(props.onApproveFolder).toBeUndefined()
    expect(props.onRetryPreparation).toBeTypeOf('function')
  })

  it('offers Retry, and no Approve folder, for a terminal that failed to start for another reason', async () => {
    const { spies, props } = renderBody(data({ lastError: 'Terminal launch failed' }))

    expect(props.onApproveFolder).toBeUndefined()
    await props.onRetryPreparation?.()
    expect(spies.retryPreparation).toHaveBeenCalledWith('t-1')
  })

  // The reason of the error is the same for every request; only this names what it is about.
  it.each([
    ['session_unconfirmed', 'It is not known whether the terminal is running. No clear answer.'],
    [null, 'No clear answer.'],
  ] as const)('says of a terminal without a session (issue: %s) what is known', (issue, text) => {
    render(
      <TerminalNodeNotices
        isAgentNode={false}
        t={translate}
        sessionId=""
        isAgentRunning={false}
        lastError="No clear answer."
        recoveryIssue={issue}
        approvalFolder={null}
        onRetryPreparation={async () => undefined}
      />,
    )
    expect(screen.getByRole('status').firstChild!.textContent).toBe(text)
    expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible()
  })

  it('offers neither action for a terminal that is running, or for another recovery issue', () => {
    expect(renderBody(data({ sessionId: 'pty-1' })).props.onRetryPreparation).toBeUndefined()
    expect(
      renderBody(data({ sessionId: 'pty-1', lastError: 'stale' })).props.onRetryPreparation,
    ).toBeUndefined()
    const remote = renderBody(data({ recoveryIssue: 'remote_worker_unavailable' })).props
    expect(remote.onApproveFolder).toBeUndefined()
    expect(remote.onRetryPreparation).toBeUndefined()
  })

  // Reload needs a conversation or a prompt, and a window that opens again starts nothing.
  it('prepares a blank agent again of which it is not known whether it started', async () => {
    const { spies, props } = renderBody(
      data({ kind: 'agent', agent, lastError: 'lost', recoveryIssue: 'session_unconfirmed' }),
    )
    render(
      <TerminalNodeNotices
        isAgentNode
        t={key => key}
        sessionId=""
        isAgentRunning={false}
        lastError="lost"
        recoveryIssue="session_unconfirmed"
        approvalFolder={null}
        onReloadSession={props.onReloadSession}
        onRetryPreparation={props.onRetryPreparation}
      />,
    )
    spies.retryPreparation.mockRejectedValueOnce(createAppError('worker.unavailable'))
    fireEvent.click(screen.getByTestId('terminal-node-agent-error-retry'))
    expect(await screen.findByText('Worker is unavailable.')).toBeVisible()
    expect(spies.retryPreparation).toHaveBeenCalledExactlyOnceWith('t-1')
    expect(spies.reloadAgentSession).not.toHaveBeenCalled()
  })

  // The Worker may have started its session: it is asked for that one, not for a second.
  it('prepares an agent again whose restore got no answer', () => {
    const { spies, props } = renderBody(
      data({
        kind: 'agent',
        agent: { ...agent, resumeSessionId: 'conversation-1', resumeSessionIdVerified: true },
        lastError: 'no answer',
        runtimeSessionBinding: { phase: 'preparing', sessionId: 'before' },
      }),
    )
    render(
      <TerminalNodeNotices
        isAgentNode
        t={key => key}
        sessionId=""
        isAgentRunning={false}
        lastError="no answer"
        recoveryIssue={null}
        approvalFolder={null}
        onReloadSession={props.onReloadSession}
        onRetryPreparation={props.onRetryPreparation}
      />,
    )
    fireEvent.click(screen.getByTestId('terminal-node-agent-error-retry'))
    expect(spies.retryPreparation).toHaveBeenCalledExactlyOnceWith('t-1')
    expect(spies.reloadAgentSession).not.toHaveBeenCalled()
  })

  it.each([
    { ...agent, prompt: 'hello' },
    { ...agent, resumeSessionId: 'conversation-1', resumeSessionIdVerified: true },
  ])('reloads an agent that has a prompt or a conversation', unconfirmedAgent => {
    const { props } = renderBody(
      data({
        kind: 'agent',
        agent: unconfirmedAgent,
        lastError: 'lost',
        recoveryIssue: 'session_unconfirmed',
      }),
    )
    expect(props.onRetryPreparation).toBeUndefined()
    expect(props.onReloadSession).toBeTypeOf('function')
  })
})
