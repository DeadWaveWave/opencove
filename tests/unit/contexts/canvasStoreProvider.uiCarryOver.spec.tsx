import React from 'react'
import { act, render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { SpaceExplorerClipboardItem } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceSpaceExplorerOverlay.operations'
import type { CanvasUiCommands } from '../../../src/contexts/workspace/presentation/renderer/store/canvasStore.ui'
import {
  CanvasStoreProvider,
  useCanvasUiCommands,
  useCanvasWorktreeOperationCommands,
  useReadCanvasUi,
  useReadCanvasWorktreeOperationsForTests,
} from '../../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext'
import type { CollapseArrangeSnapshot } from '../../../src/contexts/workspace/presentation/renderer/utils/canvasCollapseArrange'

// #821 item 4, decision D4: the explorer, its preview, the worktree operations, the drop warning
// and collapse undo belong to the workspace whose canvas made them, so the store the provider
// recreates on a switch starts without them. The explorer clipboard and the detected input mode
// belong to the user's session and the device, so the new store starts with the old one's values,
// as it does for the magnetic-snapping toggle.

const clipboardItem = {
  mode: 'cut',
  entry: { name: 'a.txt' },
} as unknown as SpaceExplorerClipboardItem

interface Recorder {
  commands: CanvasUiCommands | null
  readUi: ReturnType<typeof useReadCanvasUi> | null
  operations: ReturnType<typeof useCanvasWorktreeOperationCommands> | null
  readOperations: ReturnType<typeof useReadCanvasWorktreeOperationsForTests> | null
}

function mount() {
  const recorder: Recorder = {
    commands: null,
    readUi: null,
    operations: null,
    readOperations: null,
  }
  function Probe(): null {
    recorder.commands = useCanvasUiCommands()
    recorder.readUi = useReadCanvasUi()
    recorder.operations = useCanvasWorktreeOperationCommands()
    recorder.readOperations = useReadCanvasWorktreeOperationsForTests()
    return null
  }
  const tree = (workspaceId: string) => (
    <CanvasStoreProvider workspaceId={workspaceId}>
      <Probe />
    </CanvasStoreProvider>
  )
  const view = render(tree('workspace-a'))
  return { recorder, switchTo: (id: string) => view.rerender(tree(id)) }
}

function fillEveryField(commands: CanvasUiCommands): void {
  act(() => {
    commands.openExplorer('space-1')
    commands.setQuickPreview({
      spaceId: 'space-1',
      mountId: null,
      uri: 'file:///tmp/a.txt',
      title: 'a.txt',
      kind: 'document',
      rect: { x: 0, y: 0, width: 1, height: 1 },
      createAnchor: { x: 0, y: 0 },
    })
    commands.setExplorerClipboard(clipboardItem)
    commands.openWorktreeMismatchDrop(
      {
        spaceId: 'space-1',
        spaceName: 's',
        agentCount: 1,
        terminalCount: 0,
        anchor: { x: 0, y: 0 },
      },
      {
        draggedNodeIds: ['n1'],
        draggedNodePositionById: new Map(),
        dragStartNodePositionById: new Map(),
        dropFlowPoint: { x: 0, y: 0 },
      },
    )
    commands.recordCollapseUndo('space-1', {
      spaceId: 'space-1',
    } as unknown as CollapseArrangeSnapshot)
    commands.setDetectedInputMode('trackpad')
    commands.setWheelGestureCapture(true)
  })
}

describe('the ui slice across a workspace switch', () => {
  it('resets the explorer, its preview, the operations, the warning and the undo history', () => {
    const { recorder, switchTo } = mount()
    fillEveryField(recorder.commands!)
    expect(recorder.readUi!().explorerSpaceId).toBe('space-1')

    switchTo('workspace-b')

    const ui = recorder.readUi!()
    expect(ui.explorerSpaceId).toBeNull()
    expect(ui.quickPreview).toBeNull()
    expect(ui.worktreeMismatchDrop).toBeNull()
    expect(ui.collapseUndo.size).toBe(0)
    expect(ui.wheelGestureCaptureActive).toBe(false)
  })

  it('carries the explorer clipboard and the detected input mode over', () => {
    const { recorder, switchTo } = mount()
    fillEveryField(recorder.commands!)

    switchTo('workspace-b')

    expect(recorder.readUi!().explorerClipboard).toBe(clipboardItem)
    expect(recorder.readUi!().detectedInputMode).toBe('trackpad')
  })

  it('carries what the latest store held through A to B to A, and resets the rest again', () => {
    const { recorder, switchTo } = mount()
    fillEveryField(recorder.commands!)
    switchTo('workspace-b')
    act(() => {
      recorder.commands!.setExplorerClipboard(null)
      recorder.commands!.setDetectedInputMode('mouse')
      recorder.commands!.openExplorer('space-9')
    })

    switchTo('workspace-a')

    const ui = recorder.readUi!()
    expect(ui.explorerClipboard).toBeNull()
    expect(ui.detectedInputMode).toBe('mouse')
    expect(ui.explorerSpaceId).toBeNull()
  })

  it('starts the first store with no clipboard and the mouse mode', () => {
    const { recorder } = mount()

    expect(recorder.readUi!().explorerClipboard).toBeNull()
    expect(recorder.readUi!().detectedInputMode).toBe('mouse')
  })

  // L1 of the fix round: a flow that opened a worktree operation finishes after the user has gone
  // to another workspace, and writes to the owner it captured. That owner is the provider's, so it
  // is the same one after the switch and the operation is still there when the user comes back.
  describe('the worktree operations, which are owned by the session', () => {
    it('keep their owner, and what it holds, across A to B to A', () => {
      const { recorder, switchTo } = mount()
      const ownerOfA = recorder.operations!
      const id = ownerOfA.open('space-1', 'archive', { x: 0, y: 0 })
      act(() => ownerOfA.setPhase(id, 'running'))

      switchTo('workspace-b')
      expect(recorder.operations).toBe(ownerOfA)
      expect(recorder.readOperations!().operations.map(item => item.phase)).toEqual(['running'])

      switchTo('workspace-a')
      expect(recorder.operations).toBe(ownerOfA)
      expect(recorder.readOperations!().operations.map(item => item.phase)).toEqual(['running'])
    })

    it('take a write that a flow of A makes while B is shown', () => {
      const { recorder, switchTo } = mount()
      const ownerOfA = recorder.operations!
      const id = ownerOfA.open('space-1', 'archive', { x: 0, y: 0 })
      act(() => ownerOfA.setPhase(id, 'running'))
      switchTo('workspace-b')

      act(() => ownerOfA.setPhase(id, 'error'))
      switchTo('workspace-a')

      expect(recorder.readOperations!().operations.map(item => item.phase)).toEqual(['error'])
    })
  })
})
