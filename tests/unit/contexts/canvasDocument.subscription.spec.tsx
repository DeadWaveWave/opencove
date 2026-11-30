import React from 'react'
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import {
  CanvasStoreProvider,
  useCanvasDocument,
} from '../../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext'
import type { WorkspaceDocument } from '../../../src/contexts/workspace/presentation/renderer/store/workspaceDocument'
import { commitCanvasDocument } from '../../../src/contexts/workspace/presentation/renderer/store/workspaceDocumentCommands'
import type {
  TerminalNodeData,
  WorkspaceState,
} from '../../../src/contexts/workspace/presentation/renderer/types'
import type { Node } from '@xyflow/react'
import { seedWorkspaceCanvasStore } from '../../support/workspaceCanvasStoreHarness'

const A = 'ws-a'
const B = 'ws-b'

const selectNodes = (document: WorkspaceDocument) => document.nodes
const selectActiveSpaceId = (document: WorkspaceDocument) => document.activeSpaceId

function node(id: string): Node<TerminalNodeData> {
  return {
    id,
    position: { x: 0, y: 0 },
    data: { kind: 'note', width: 100, height: 100 } as TerminalNodeData,
  }
}

function workspace(id: string, nodes: Node<TerminalNodeData>[]): WorkspaceState {
  return {
    id,
    name: id,
    path: `/tmp/${id}`,
    worktreesRoot: '',
    nodes,
    spaces: [],
    activeSpaceId: null,
    spaceArchiveRecords: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    isMinimapVisible: false,
  }
}

function setup<T>(selector: (document: WorkspaceDocument) => T, nodesOfA = [node('a1')]) {
  seedWorkspaceCanvasStore({ workspaceId: A })
  useAppStore.setState({
    workspaces: [workspace(A, nodesOfA), workspace(B, [node('b1')])],
    activeWorkspaceId: A,
  })
  let shown = A
  const rendered: Array<{ workspaceId: string; value: T }> = []
  const hook = renderHook(
    () => {
      const value = useCanvasDocument(selector)
      rendered.push({ workspaceId: shown, value })
      return value
    },
    {
      wrapper: ({ children }) => (
        <CanvasStoreProvider workspaceId={shown}>{children}</CanvasStoreProvider>
      ),
    },
  )
  return {
    ...hook,
    rendered,
    show: (next: string) => {
      shown = next
      hook.rerender()
    },
  }
}

// #647 S9 (Decision 2): the canvas reads the committed document by subscription, from the store of
// its own workspace, as a leaf; Inner takes no document prop.
describe('useCanvasDocument', () => {
  it('renders the selected part of the document again when a write changes it', () => {
    const { result } = setup(selectNodes)
    expect(result.current.map(candidate => candidate.id)).toEqual(['a1'])

    act(() => {
      commitCanvasDocument(A, document => ({ ...document, nodes: [node('a1'), node('a2')] }))
    })

    expect(result.current.map(candidate => candidate.id)).toEqual(['a1', 'a2'])
  })

  it('reads the document of the new workspace in the render that receives it', () => {
    const { result, rendered, show } = setup(selectNodes)
    const before = rendered.length

    act(() => show(B))

    expect(result.current.map(candidate => candidate.id)).toEqual(['b1'])
    // No render of the switch shows the old workspace's nodes under the new workspace's id.
    const afterSwitch = rendered.slice(before)
    expect(afterSwitch.length).toBeGreaterThan(0)
    for (const render of afterSwitch) {
      expect(render.workspaceId).toBe(B)
      expect(render.value.map(candidate => candidate.id)).toEqual(['b1'])
    }
  })

  it('does not render for a write that leaves the selected value equal', () => {
    const { rendered } = setup(selectActiveSpaceId)
    const before = rendered.length

    act(() => {
      commitCanvasDocument(A, document => ({ ...document, nodes: [node('a1'), node('a2')] }))
    })

    expect(rendered.length).toBe(before)
  })

  it('reads the empty document when its workspace is gone', () => {
    const { result } = setup(selectNodes)

    act(() => {
      useAppStore.setState({ workspaces: [workspace(B, [])] })
    })

    expect(result.current).toEqual([])
  })

  // A leaf that unmounts must not stay subscribed to the app store.
  it('unsubscribes from the store when the leaf unmounts', () => {
    seedWorkspaceCanvasStore({ workspaceId: A })
    const unsubscribes: Array<ReturnType<typeof vi.fn>> = []
    const real = useAppStore.subscribe
    const spy = vi.spyOn(useAppStore, 'subscribe').mockImplementation(listener => {
      const stop = vi.fn(real(listener))
      unsubscribes.push(stop)
      return stop
    })
    const { unmount } = renderHook(() => useCanvasDocument(selectNodes), {
      wrapper: ({ children }) => (
        <CanvasStoreProvider workspaceId={A}>{children}</CanvasStoreProvider>
      ),
    })
    expect(unsubscribes.length).toBeGreaterThan(0)
    expect(unsubscribes.some(stop => stop.mock.calls.length > 0)).toBe(false)

    unmount()

    expect(unsubscribes.every(stop => stop.mock.calls.length > 0)).toBe(true)
    spy.mockRestore()
  })
})
