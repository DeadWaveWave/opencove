import React, { useLayoutEffect, useRef } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ReactFlowProvider, useStoreApi } from '@xyflow/react'
import { afterEach, expect, it } from 'vitest'
import { applyUiLanguage } from '../../../src/app/renderer/i18n'
import { WorkspaceEdgeBeacons } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceEdgeBeacons'
import { EDGE_BEACON_LIMIT } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/edgeBeacons'
import { CollapsedCard } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/collapse/CollapsedCard'
import { CanvasStoreTestProvider } from '../../support/canvasStoreTestHarness'
import { createTerminalAgentWorkspace } from '../contexts/terminalAgentExit.testSupport'
import { useAppStore } from '@app/renderer/shell/store/useAppStore'

function Viewport() {
  const store = useStoreApi()
  useLayoutEffect(() => {
    store.setState({ width: 1000, height: 600, transform: [0, 0, 1] })
  }, [store])
  return null
}
/** Windows that wait beyond the right edge, one below the other. */
function WaitingWindows({ count }: { count: number }) {
  const [first] = createTerminalAgentWorkspace().nodes
  const nodes = Array.from({ length: count }, (_, index) => ({
    ...first,
    id: `waiting-${index}`,
    position: { x: 1800, y: index * 400 },
    data: {
      ...first.data,
      agentRuntimeObservation: {
        status: 'waiting' as const,
        source: 'claude_hook' as const,
        hookInstallState: 'installed' as const,
        degraded: false,
        blockedReason: null,
      },
    },
  }))
  return (
    <>
      <Viewport />
      <WorkspaceEdgeBeacons nodes={nodes} canvasRef={useRef<HTMLDivElement | null>(null)} />
    </>
  )
}
function Surfaces({
  blockedReason,
  title = 'Review agent',
}: {
  blockedReason: 'permission' | 'question' | 'plan' | null
  title?: string
}) {
  const node = createTerminalAgentWorkspace().nodes[0]
  node.data.title = title
  node.position = { x: 1800, y: 200 }
  node.data.agentRuntimeObservation = {
    status: 'waiting',
    source: 'claude_hook',
    hookInstallState: 'installed',
    degraded: false,
    blockedReason,
  }
  const canvasRef = useRef<HTMLDivElement | null>(null)
  return (
    <>
      <Viewport />
      <WorkspaceEdgeBeacons nodes={[node]} canvasRef={canvasRef} />
      <CollapsedCard id={node.id} data={node.data} onExpand={() => {}} />
    </>
  )
}

afterEach(async () => {
  cleanup()
  await applyUiLanguage('en')
})

const cases = [
  ['en', 'permission', 'Needs approval'],
  ['en', 'question', 'Has a question'],
  ['en', 'plan', 'Plan ready for review'],
  ['en', null, 'Needs your answer'],
  ['zh-CN', 'permission', '需要批准'],
  ['zh-CN', 'question', '有问题想问你'],
  ['zh-CN', 'plan', '计划待审阅'],
  ['zh-CN', null, '需要你回复'],
] as const
it.each(cases)(
  'uses the same visible and accessible reason on both surfaces: %s/%s',
  async (language, blockedReason, label) => {
    await applyUiLanguage(language)
    render(
      <CanvasStoreTestProvider>
        <ReactFlowProvider>
          <Surfaces blockedReason={blockedReason} />
        </ReactFlowProvider>
      </CanvasStoreTestProvider>,
    )
    const beacon = screen.getByTestId('workspace-edge-beacon-terminal-1')
    expect(beacon.querySelector('.workspace-edge-beacon__status')).toHaveTextContent(label)
    expect(beacon).toHaveAccessibleName(
      language === 'en' ? `Go to Review agent, ${label}` : `前往 Review agent，${label}`,
    )
    const collapsed = screen.getByTestId('node-expand')
    // The tooltip names the card and its state; the state is also on the card itself.
    expect(collapsed.getAttribute('title')?.split('\n')).toContain(label)
    expect(screen.getByTestId('collapsed-node-terminal-1')).toHaveTextContent(label)
    expect(collapsed).toHaveAttribute('aria-description', label)
    expect(screen.getByTestId('collapsed-node-terminal-1')).toHaveAttribute(
      'data-status',
      'waiting',
    )
  },
)
it('refreshes a beacon reason and keeps an untitled window distinguishable from its status', async () => {
  await applyUiLanguage('en')
  const { rerender } = render(
    <CanvasStoreTestProvider>
      <ReactFlowProvider>
        <Surfaces title="" blockedReason={null} />
      </ReactFlowProvider>
    </CanvasStoreTestProvider>,
  )
  const beacon = screen.getByTestId('workspace-edge-beacon-terminal-1')
  // Its card calls an untitled agent by its provider too.
  expect(beacon).toHaveAccessibleName('Go to codex, Needs your answer')
  rerender(
    <CanvasStoreTestProvider>
      <ReactFlowProvider>
        <Surfaces title="" blockedReason="permission" />
      </ReactFlowProvider>
    </CanvasStoreTestProvider>,
  )
  expect(beacon).toHaveAccessibleName('Go to codex, Needs approval')
})

// A window folded into its card would stay folded if the camera only went to where it lies.
it('names the agent as its window does, and opens it like every other way to an agent', async () => {
  await applyUiLanguage('en')
  const before = useAppStore.getState()
  useAppStore.setState({ activeWorkspaceId: 'workspace-1', focusRequest: null })
  try {
    render(
      <CanvasStoreTestProvider>
        <ReactFlowProvider>
          <Surfaces title="codex · Review the login page" blockedReason="permission" />
        </ReactFlowProvider>
      </CanvasStoreTestProvider>,
    )
    const beacon = screen.getByTestId('workspace-edge-beacon-terminal-1')
    expect(beacon).toHaveAccessibleName('Go to Review the login page, Needs approval')

    fireEvent.click(beacon)
    expect(useAppStore.getState().focusRequest).toMatchObject({
      kind: 'node',
      workspaceId: 'workspace-1',
      nodeId: 'terminal-1',
      focusInput: true,
    })
  } finally {
    useAppStore.setState(before)
  }
})
it.each([
  ['en', 1, '1 more window waiting for you'],
  ['en', 2, '2 more windows waiting for you'],
  ['zh-CN', 1, '还有 1 个窗口在等待你'],
] as const)('counts the windows it has no beacon for: %s/%i', async (language, more, name) => {
  await applyUiLanguage(language)
  render(
    <CanvasStoreTestProvider>
      <ReactFlowProvider>
        <WaitingWindows count={EDGE_BEACON_LIMIT + more} />
      </ReactFlowProvider>
    </CanvasStoreTestProvider>,
  )
  expect(screen.getByTestId('workspace-edge-beacon-more')).toHaveAccessibleName(name)
})
