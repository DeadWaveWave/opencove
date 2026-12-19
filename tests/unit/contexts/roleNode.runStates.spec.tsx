import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { RoleNode } from '../../../src/contexts/workspace/presentation/renderer/components/RoleNode'
import type { RoleNodeData } from '../../../src/contexts/workspace/presentation/renderer/types'

vi.mock('@xyflow/react', () => ({
  Handle: () => null,
  Position: { Left: 'left', Right: 'right' },
  useStoreApi: () => ({ getState: () => ({ transform: [0, 0, 1] }) }),
  useStore: (selector: (state: unknown) => unknown) => selector({ transform: [0, 0, 1] }),
}))

const now = new Date().toISOString()
const role: RoleNodeData = {
  roleId: 'role-1',
  roleName: 'Reviewer',
  roleDescription: 'Audit changes',
  promptTemplate: 'Review: {{input}}',
  inputHint: '',
  outputFormat: '',
  input: 'look',
  selectedProvider: null,
  linkedAgentNodeId: null,
  runHistory: [
    {
      id: 'run-2',
      input: 'Second pass',
      prompt: 'p',
      outputFormat: '',
      provider: 'codex',
      agentNodeId: 'agent-2',
      sessionId: null,
      createdAt: now,
    },
    {
      id: 'run-1',
      input: '',
      prompt: 'p',
      outputFormat: '',
      provider: 'codex',
      agentNodeId: 'agent-1',
      sessionId: null,
      createdAt: now,
    },
  ] as RoleNodeData['runHistory'],
  createdAt: null,
  updatedAt: null,
}

function renderRole(props: Partial<React.ComponentProps<typeof RoleNode>> = {}) {
  const handlers = {
    onRun: vi.fn(),
    onLocateAgent: vi.fn(),
    onRestoreDefinition: vi.fn(),
  }
  render(
    <RoleNode
      title="Reviewer"
      role={role}
      position={{ x: 0, y: 0 }}
      width={420}
      height={320}
      providerOptions={['codex']}
      selectedProvider="codex"
      lastError={null}
      onClose={vi.fn()}
      onProviderChange={vi.fn()}
      onInputSave={vi.fn()}
      onResize={vi.fn()}
      {...handlers}
      {...props}
    />,
  )
  return handlers
}

describe('RoleNode run states', () => {
  it('says it is starting and cannot be pressed again while the agent starts', () => {
    const { onRun } = renderRole({ isLaunching: true })

    const run = screen.getByTestId('role-node-run')
    expect(run).toBeDisabled()
    expect(run).toHaveTextContent(/starting agent|正在启动/i)
    fireEvent.click(run)
    expect(onRun).not.toHaveBeenCalled()
  })

  it('offers to show the open agent of the last run, and Run reads "Run again"', () => {
    const { onLocateAgent } = renderRole({ liveAgentNodeIds: new Set(['agent-2']) })

    expect(screen.getByTestId('role-node-run')).toHaveTextContent(/run again|再运行一次/i)
    fireEvent.click(screen.getByTestId('role-node-locate-agent'))
    expect(onLocateAgent).toHaveBeenCalledWith('agent-2')
  })

  it('counts the runs and lists them, with Show window only for open ones', () => {
    const { onLocateAgent } = renderRole({ liveAgentNodeIds: new Set(['agent-2']) })

    const history = screen.getByTestId('role-node-history')
    expect(history).toHaveTextContent(/ran 2 times|已运行 2 次/i)
    fireEvent.click(history)

    expect(screen.getByTestId('role-node-history-item-run-2')).toHaveTextContent('Second pass')
    expect(screen.queryByTestId('role-node-history-locate-run-1')).toBeNull()
    fireEvent.click(screen.getByTestId('role-node-history-locate-run-2'))
    expect(onLocateAgent).toHaveBeenCalledWith('agent-2')
  })

  it('marks a deleted role, disables Run and offers to recreate it from the window', () => {
    const { onRestoreDefinition } = renderRole({ isDefinitionMissing: true })

    expect(screen.getByTestId('role-node-deleted-badge')).toBeVisible()
    expect(screen.getByTestId('role-node-run')).toBeDisabled()
    fireEvent.click(screen.getByTestId('role-node-restore'))
    expect(onRestoreDefinition).toHaveBeenCalledTimes(1)
  })
})
