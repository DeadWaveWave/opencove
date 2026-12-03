import { describe, expect, it, vi } from 'vitest'
import type { SpaceExplorerClipboardItem } from '../components/workspaceCanvas/view/WorkspaceSpaceExplorerOverlay.operations'
import type {
  SpaceWorktreeMismatchDropWarningState,
  SpaceWorktreeMismatchPendingDrop,
  WorkspaceCanvasQuickPreviewState,
} from '../components/workspaceCanvas/types'
import type { CollapseArrangeSnapshot } from '../utils/canvasCollapseArrange'
import { createCanvasStore } from './canvasStore'

// #821 item 4: the state that the explorer, the worktree operations, the drop warning, collapse
// undo and the input detector kept in hooks of `WorkspaceCanvasInner` lives in the `ui` slice, and
// every command is an equal-value no-op.

function preview(spaceId: string, uri = 'file:///tmp/a.txt'): WorkspaceCanvasQuickPreviewState {
  return {
    spaceId,
    mountId: null,
    uri,
    title: 'a.txt',
    kind: 'document',
    rect: { x: 0, y: 0, width: 10, height: 10 },
    createAnchor: { x: 0, y: 0 },
  }
}

const clipboardItem = {
  mode: 'copy',
  entry: { name: 'a.txt' },
} as unknown as SpaceExplorerClipboardItem

const warning: SpaceWorktreeMismatchDropWarningState = {
  spaceId: 'space-1',
  spaceName: 'Space 1',
  agentCount: 1,
  terminalCount: 0,
  anchor: { x: 1, y: 2 },
}

function pendingDrop(nodeId: string): SpaceWorktreeMismatchPendingDrop {
  return {
    draggedNodeIds: [nodeId],
    draggedNodePositionById: new Map([[nodeId, { x: 1, y: 1 }]]),
    dragStartNodePositionById: new Map([[nodeId, { x: 0, y: 0 }]]),
    dropFlowPoint: { x: 5, y: 5 },
  }
}

const snapshot = { spaceId: 'space-1' } as unknown as CollapseArrangeSnapshot

function observed() {
  const store = createCanvasStore()
  const listener = vi.fn()
  store.api.subscribe(listener)
  return { ...store, listener, ui: () => store.api.getState().ui }
}

describe('canvas store, feature-local UI state (#821 item 4)', () => {
  it('starts closed, empty and in mouse mode', () => {
    const { ui } = observed()

    expect(ui()).toMatchObject({
      explorerSpaceId: null,
      quickPreview: null,
      explorerClipboard: null,
      worktreeOperations: [],
      nextWorktreeOperationId: 0,
      worktreeMismatchDrop: null,
      detectedInputMode: 'mouse',
      wheelGestureCaptureActive: false,
    })
    expect(ui().collapseUndo.size).toBe(0)
  })

  describe('the explorer and its quick preview', () => {
    it('opens a Space with a trimmed id, and an empty id opens nothing', () => {
      const { commands, ui, listener } = observed()

      commands.ui.openExplorer('  space-1 ')
      expect(ui().explorerSpaceId).toBe('space-1')
      expect(listener).toHaveBeenCalledTimes(1)

      commands.ui.openExplorer('   ')
      commands.ui.openExplorer('space-1')
      expect(listener).toHaveBeenCalledTimes(1)
    })

    it('keeps the preview inside the open Space: a preview of another Space is refused', () => {
      const { commands, ui, listener } = observed()

      commands.ui.setQuickPreview(preview('space-1'))
      expect(ui().quickPreview).toBeNull()
      expect(listener).not.toHaveBeenCalled()

      commands.ui.openExplorer('space-1')
      commands.ui.setQuickPreview(preview('space-2'))
      expect(ui().quickPreview).toBeNull()

      const own = preview('space-1')
      commands.ui.setQuickPreview(own)
      expect(ui().quickPreview).toBe(own)
    })

    it('clears the preview when the explorer closes, toggles closed, or opens another Space', () => {
      const { commands, ui } = observed()
      commands.ui.openExplorer('space-1')
      commands.ui.setQuickPreview(preview('space-1'))
      commands.ui.closeExplorer()
      expect(ui()).toMatchObject({ explorerSpaceId: null, quickPreview: null })

      commands.ui.openExplorer('space-1')
      commands.ui.setQuickPreview(preview('space-1'))
      commands.ui.toggleExplorer('space-1')
      expect(ui()).toMatchObject({ explorerSpaceId: null, quickPreview: null })

      commands.ui.openExplorer('space-1')
      commands.ui.setQuickPreview(preview('space-1'))
      commands.ui.openExplorer('space-2')
      expect(ui()).toMatchObject({ explorerSpaceId: 'space-2', quickPreview: null })
    })

    it('keeps the preview when the explorer opens the Space it already shows', () => {
      const { commands, ui } = observed()
      commands.ui.openExplorer('space-1')
      const own = preview('space-1')
      commands.ui.setQuickPreview(own)

      commands.ui.openExplorer('space-1')

      expect(ui().quickPreview).toBe(own)
    })

    it('toggles another Space open and notifies nobody for an empty toggle', () => {
      const { commands, ui, listener } = observed()
      commands.ui.openExplorer('space-1')
      listener.mockClear()

      commands.ui.toggleExplorer(' ')
      expect(listener).not.toHaveBeenCalled()

      commands.ui.toggleExplorer('space-2')
      expect(ui().explorerSpaceId).toBe('space-2')
    })

    it('notifies nobody for an equal write', () => {
      const { commands, listener } = observed()
      commands.ui.closeExplorer()
      commands.ui.setQuickPreview(null)
      commands.ui.setExplorerClipboard(null)
      commands.ui.openExplorer('space-1')
      const own = preview('space-1')
      commands.ui.setQuickPreview(own)
      commands.ui.setExplorerClipboard(clipboardItem)
      listener.mockClear()

      commands.ui.openExplorer('space-1')
      commands.ui.setQuickPreview(own)
      commands.ui.setExplorerClipboard(clipboardItem)

      expect(listener).not.toHaveBeenCalled()
    })

    it('stores the explorer clipboard', () => {
      const { commands, ui } = observed()

      commands.ui.setExplorerClipboard(clipboardItem)
      expect(ui().explorerClipboard).toBe(clipboardItem)

      commands.ui.setExplorerClipboard(null)
      expect(ui().explorerClipboard).toBeNull()
    })
  })

  describe('worktree operations', () => {
    it('opens a draft, returns its id, and keeps only the running operations beside it', () => {
      const { commands, ui } = observed()

      const first = commands.ui.openWorktreeOperation('space-1', 'create', { x: 1, y: 2 })
      expect(ui().worktreeOperations).toEqual([
        {
          id: first,
          spaceId: 'space-1',
          initialViewMode: 'create',
          anchor: { x: 1, y: 2 },
          phase: 'draft',
        },
      ])

      commands.ui.setWorktreeOperationPhase(first, 'running')
      const second = commands.ui.openWorktreeOperation('space-2', 'archive', { x: 3, y: 4 })
      expect(second).not.toBe(first)
      expect(ui().worktreeOperations.map(operation => [operation.id, operation.phase])).toEqual([
        [first, 'running'],
        [second, 'draft'],
      ])

      const third = commands.ui.openWorktreeOperation('space-3', 'create', { x: 0, y: 0 })
      expect(ui().worktreeOperations.map(operation => operation.id)).toEqual([first, third])
    })

    it('closes an operation, and a write to a closed one is a no-op', () => {
      const { commands, ui, listener } = observed()
      const id = commands.ui.openWorktreeOperation('space-1', 'create', { x: 0, y: 0 })
      commands.ui.closeWorktreeOperation(id)
      expect(ui().worktreeOperations).toEqual([])
      listener.mockClear()

      commands.ui.closeWorktreeOperation(id)
      commands.ui.setWorktreeOperationPhase(id, 'error')

      expect(ui().worktreeOperations).toEqual([])
      expect(listener).not.toHaveBeenCalled()
    })

    it('notifies nobody for an equal phase', () => {
      const { commands, listener } = observed()
      const id = commands.ui.openWorktreeOperation('space-1', 'create', { x: 0, y: 0 })
      listener.mockClear()

      commands.ui.setWorktreeOperationPhase(id, 'draft')

      expect(listener).not.toHaveBeenCalled()
    })

    it('closes the Space action menu in the same write', () => {
      const { commands, ui, listener } = observed()
      commands.ui.openSpaceActionMenu({ spaceId: 'space-1', x: 1, y: 1 })
      listener.mockClear()

      commands.ui.openWorktreeOperation('space-1', 'create', { x: 0, y: 0 })

      expect(ui().spaceActionMenu).toBeNull()
      expect(listener).toHaveBeenCalledTimes(1)
    })
  })

  describe('the worktree mismatch drop', () => {
    it('is one value: the warning and the pending drop open and resolve together', () => {
      const { commands, ui } = observed()
      const pending = pendingDrop('n1')

      commands.ui.openWorktreeMismatchDrop(warning, pending)

      expect(ui().worktreeMismatchDrop).toEqual({ warning, pending })
    })

    it('resolves to the pending drop once, and to null the second time', () => {
      const { commands, ui } = observed()
      const pending = pendingDrop('n1')
      commands.ui.openWorktreeMismatchDrop(warning, pending)

      expect(commands.ui.resolveWorktreeMismatchDrop()).toBe(pending)
      expect(ui().worktreeMismatchDrop).toBeNull()
      expect(commands.ui.resolveWorktreeMismatchDrop()).toBeNull()
    })

    it('a second open replaces the first as one value', () => {
      const { commands, ui } = observed()
      commands.ui.openWorktreeMismatchDrop(warning, pendingDrop('n1'))
      const second = pendingDrop('n2')
      const secondWarning = { ...warning, spaceId: 'space-2' }

      commands.ui.openWorktreeMismatchDrop(secondWarning, second)

      expect(ui().worktreeMismatchDrop).toEqual({ warning: secondWarning, pending: second })
      expect(commands.ui.resolveWorktreeMismatchDrop()).toBe(second)
    })

    it('notifies nobody when there is nothing to resolve', () => {
      const { commands, listener } = observed()

      expect(commands.ui.resolveWorktreeMismatchDrop()).toBeNull()

      expect(listener).not.toHaveBeenCalled()
    })
  })

  describe('collapse undo', () => {
    it('records an entry per Space and discards it', () => {
      const { commands, ui } = observed()

      commands.ui.recordCollapseUndo('space-1', snapshot)
      expect(ui().collapseUndo.get('space-1')).toBe(snapshot)

      commands.ui.discardCollapseUndo('space-1')
      expect(ui().collapseUndo.has('space-1')).toBe(false)
    })

    it('notifies nobody for an equal entry or a missing one', () => {
      const { commands, listener } = observed()
      commands.ui.recordCollapseUndo('space-1', snapshot)
      listener.mockClear()

      commands.ui.recordCollapseUndo('space-1', snapshot)
      commands.ui.discardCollapseUndo('space-2')

      expect(listener).not.toHaveBeenCalled()
    })
  })

  describe('the input detector', () => {
    it('stores the detected mode and the capture flag, and notifies nobody for an equal write', () => {
      const { commands, ui, listener } = observed()

      commands.ui.setDetectedInputMode('trackpad')
      commands.ui.setWheelGestureCapture(true)
      expect(ui()).toMatchObject({ detectedInputMode: 'trackpad', wheelGestureCaptureActive: true })
      expect(listener).toHaveBeenCalledTimes(2)

      commands.ui.setDetectedInputMode('trackpad')
      commands.ui.setWheelGestureCapture(true)
      expect(listener).toHaveBeenCalledTimes(2)
    })
  })

  describe('a store created after another', () => {
    it('starts with the clipboard and the detected mode it is given, and with nothing else', () => {
      const { api } = createCanvasStore({
        explorerClipboard: clipboardItem,
        detectedInputMode: 'trackpad',
      })

      expect(api.getState().ui).toMatchObject({
        explorerClipboard: clipboardItem,
        detectedInputMode: 'trackpad',
        explorerSpaceId: null,
        quickPreview: null,
        worktreeOperations: [],
        worktreeMismatchDrop: null,
        wheelGestureCaptureActive: false,
      })
      expect(api.getState().ui.collapseUndo.size).toBe(0)
    })

    it('puts the carried values in the initial state too', () => {
      const { api } = createCanvasStore({ detectedInputMode: 'trackpad' })

      expect(api.getInitialState().ui.detectedInputMode).toBe('trackpad')
    })
  })
})
