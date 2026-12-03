import React from 'react'
import { act, render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useWorkspaceCanvasSpaceUi } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useSpaceUi'
import { useSpaceWorktreeBusyLabels } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useSpaceWorktreeBusyLabels'
import {
  CanvasStoreProvider,
  useCanvasWorktreeOperations,
} from '../../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext'
import type { SpaceWorktreeOperationState } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/types'

// The fix round of #821 item 4 (rule L1). On `main` the create and archive windows were state of a
// hook that no switch remounts, so a flow that started in workspace A and finished while B was shown
// still wrote its phase where A would show it again. The canvas store is recreated per workspace, so
// the operations live in the owner the provider keeps for the session. A flow of A holds the commands
// of the render that started it; this is what they do after a switch.

vi.mock('@app/renderer/i18n', () => {
  const translation = { t: (key: string) => key }
  return { useTranslation: () => translation }
})

const selectOperations = (state: {
  operations: readonly SpaceWorktreeOperationState[]
}): readonly SpaceWorktreeOperationState[] => state.operations

interface Seen {
  ui: ReturnType<typeof useWorkspaceCanvasSpaceUi> | null
  operations: readonly SpaceWorktreeOperationState[]
  labels: ReadonlyMap<string, string>
}

function mount() {
  const seen: Seen = { ui: null, operations: [], labels: new Map() }
  function Host(): null {
    seen.ui = useWorkspaceCanvasSpaceUi({
      workspacePath: '/tmp/repo',
      handlePaneClick: () => undefined,
      handlePaneContextMenu: () => undefined,
      handleNodeContextMenu: () => undefined,
      handleSelectionContextMenu: () => undefined,
    })
    seen.operations = useCanvasWorktreeOperations(selectOperations)
    seen.labels = useSpaceWorktreeBusyLabels(seen.operations)
    return null
  }
  const tree = (workspaceId: string) => (
    <CanvasStoreProvider workspaceId={workspaceId}>
      <Host />
    </CanvasStoreProvider>
  )
  const view = render(tree('workspace-a'))
  return { seen, switchTo: (id: string) => view.rerender(tree(id)) }
}

describe('a worktree operation that outlives the workspace it was started in', () => {
  it('shows its busy label again when A is shown while it still runs', () => {
    const { seen, switchTo } = mount()
    act(() => seen.ui!.openSpaceArchive('space-a', { x: 1, y: 2 }))
    act(() => seen.ui!.setSpaceWorktreeOperationPhase(seen.operations[0].id, 'running'))
    expect(seen.labels.get('space-a')).toBe('worktree.archivingSpace')

    switchTo('workspace-b')
    switchTo('workspace-a')

    expect(seen.operations).toHaveLength(1)
    expect(seen.labels.get('space-a')).toBe('worktree.archivingSpace')
  })

  it('shows the result of a flow of A that completed while B was shown', () => {
    const { seen, switchTo } = mount()
    act(() => seen.ui!.openSpaceCreateWorktree('space-a', { x: 1, y: 2 }))
    const id = seen.operations[0].id
    const setPhaseOfA = seen.ui!.setSpaceWorktreeOperationPhase
    act(() => setPhaseOfA(id, 'running'))
    switchTo('workspace-b')

    act(() => setPhaseOfA(id, 'error'))
    switchTo('workspace-a')

    expect(seen.operations.map(operation => operation.phase)).toEqual(['error'])
    expect(seen.labels.has('space-a')).toBe(false)
  })

  it('closes from A the window that A opened, after a round trip', () => {
    const { seen, switchTo } = mount()
    act(() => seen.ui!.openSpaceArchive('space-a', { x: 1, y: 2 }))
    const id = seen.operations[0].id
    const closeOfA = seen.ui!.closeSpaceWorktree
    switchTo('workspace-b')
    switchTo('workspace-a')

    act(() => closeOfA(id))

    expect(seen.operations).toEqual([])
  })
})
