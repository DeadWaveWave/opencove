import { act } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useWorkspaceCanvasSelectNode } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useSelectNode'
import type { CanvasSelectionState } from '@contexts/workspace/presentation/renderer/store/canvasStore.selection'
import {
  useCanvasSelection,
  useCanvasSelectionCommands,
  useReadCanvasSelection,
} from '@contexts/workspace/presentation/renderer/store/canvasStoreContext'
import {
  createCanvasDocumentHarness,
  renderInCanvasDocument,
} from '../../support/canvasDocumentHarness'
import { createRowNodes } from '../../support/canvasSelectionFixtures'

// The drag-surface mode is derived from the selection, so the canvas store's selection slice holds
// it and the selection writers write it with the ids, in one update (S9 of #647, Decision 6). It
// used to be a custom field of React Flow's store that outlived a workspace switch.

const selectMode = (selection: CanvasSelectionState) => selection.dragSurfaceMode
const selectWhole = (selection: CanvasSelectionState) => selection

function setup() {
  createCanvasDocumentHarness({ workspaceId: 'workspace-a', nodes: createRowNodes(['a', 'b']) })
  let shown = 'workspace-a'
  let renders = 0
  const view = renderInCanvasDocument(
    () => {
      renders += 1
      useCanvasSelection(selectWhole)
      return {
        selectNode: useWorkspaceCanvasSelectNode(),
        readSelection: useReadCanvasSelection(),
        commands: useCanvasSelectionCommands(),
        mode: useCanvasSelection(selectMode),
      }
    },
    { workspaceId: () => shown },
  )
  return {
    view,
    renders: () => renders,
    show: (workspaceId: string) =>
      act(() => {
        shown = workspaceId
        view.rerender()
      }),
  }
}

describe('the drag-surface mode of the selection', () => {
  it('is off for a plain selection', () => {
    const { view } = setup()

    act(() => view.result.current.selectNode('a'))

    expect(view.result.current.mode).toBe(false)
    expect(view.result.current.readSelection().nodeIds).toEqual(['a'])
  })

  it('turns on with the ids when a window is added to the selection with the toggle', () => {
    const { view, renders } = setup()
    act(() => view.result.current.selectNode('a'))
    const before = renders()

    act(() => view.result.current.selectNode('b', { toggle: true }))

    expect(view.result.current.readSelection().nodeIds).toEqual(['a', 'b'])
    expect(view.result.current.mode).toBe(true)
    // One store update wrote the ids and the mode, so one render saw both.
    expect(renders() - before).toBe(1)
  })

  it('is written by the same command as the ids, not by a second write', () => {
    const { view } = setup()
    act(() => view.result.current.selectNode('a'))
    const select = vi.spyOn(view.result.current.commands, 'select')
    const others = [
      vi.spyOn(view.result.current.commands, 'setNodeIds'),
      vi.spyOn(view.result.current.commands, 'setSpaceIds'),
    ]

    act(() => view.result.current.selectNode('b', { toggle: true }))

    expect(select).toHaveBeenCalledExactlyOnceWith({
      nodeIds: ['a', 'b'],
      spaceIds: [],
      dragSurfaceMode: true,
    })
    others.forEach(spy => expect(spy).not.toHaveBeenCalled())
  })

  it('resets with the workspace: the next workspace starts with the mode off', () => {
    const { view, show } = setup()
    act(() => view.result.current.selectNode('a'))
    act(() => view.result.current.selectNode('b', { toggle: true }))
    expect(view.result.current.mode).toBe(true)

    show('workspace-b')

    expect(view.result.current.mode).toBe(false)
  })
})
