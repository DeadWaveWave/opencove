import React, { StrictMode, type ReactNode } from 'react'
import { act, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import {
  CanvasStoreProvider,
  useCanvasSelectionCommands,
  useCanvasUiCommands,
  useReadCanvasSelection,
  useReadCanvasUi,
} from '../../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext'
import { commitCanvasDocument } from '../../../src/contexts/workspace/presentation/renderer/store/workspaceDocumentCommands'
import type { WorkspaceSpaceState } from '../../../src/contexts/workspace/presentation/renderer/types'
import { createRowNodes } from '../../support/canvasSelectionFixtures'
import { seedWorkspaceCanvasStore } from '../../support/workspaceCanvasStoreHarness'

// What this spec isolates is the document reactions of `CanvasEffects` (S9 of #647): the heavy
// bindings are recorders, so the order they are called in is observable and the camera is not.
const calls = vi.hoisted(() => ({ order: [] as string[], focusNode: vi.fn() }))
const flow = vi.hoisted(() => ({ initialized: false }))

function recorder(name: string) {
  return () => {
    calls.order.push(name)
  }
}

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useCreationActivation',
  () => ({
    useWorkspaceCanvasCreationActivation: recorder('creationActivation'),
  }),
)
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useCanvasViewportCommit',
  () => ({
    useCanvasViewportCommit: recorder('commitPoint'),
  }),
)
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useViewportNavigation',
  () => ({
    useWorkspaceCanvasViewportNavigation: recorder('navigation'),
  }),
)
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useDeleteSelectionKey',
  () => ({
    useDeleteSelectionKey: recorder('deleteKey'),
  }),
)
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useFocusTargetZoomPreview',
  () => ({
    useFocusTargetZoomPreview: recorder('preview'),
  }),
)
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/usePtyTaskCompletion',
  () => ({
    useWorkspaceCanvasPtyTaskCompletion: recorder('ptyCompletion'),
  }),
)

vi.mock('@xyflow/react', async importOriginal => {
  const actual = await importOriginal<typeof import('@xyflow/react')>()
  const instances = new Map<boolean, object>()
  return {
    ...actual,
    useReactFlow: () => {
      const key = flow.initialized
      if (!instances.has(key)) {
        instances.set(key, {
          viewportInitialized: key,
          getNode: () => null,
          getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
          setViewport: () => undefined,
          setCenter: () => undefined,
        })
      }
      return instances.get(key)
    },
  }
})

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/helpers',
  async importOriginal => {
    const actual =
      await importOriginal<
        typeof import('../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/helpers')
      >()
    return { ...actual, focusNodeInViewport: calls.focusNode }
  },
)

import { CanvasEffects } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/CanvasEffects'

const A = 'ws-a'
const B = 'ws-b'

let probe: {
  selection: ReturnType<typeof useCanvasSelectionCommands>
  readSelection: ReturnType<typeof useReadCanvasSelection>
  ui: ReturnType<typeof useCanvasUiCommands>
  readUi: ReturnType<typeof useReadCanvasUi>
}

function Probe(): null {
  probe = {
    selection: useCanvasSelectionCommands(),
    readSelection: useReadCanvasSelection(),
    ui: useCanvasUiCommands(),
    readUi: useReadCanvasUi(),
  }
  return null
}

const closeSpaceExplorer = vi.fn()

function effects(workspaceId: string, openExplorerSpaceId: string | null = null): ReactNode {
  return (
    <CanvasStoreProvider workspaceId={workspaceId}>
      <Probe />
      <CanvasEffects
        workspaceId={workspaceId}
        canvasRef={{ current: null }}
        focusNodeTargetZoom={1}
        isFocusNodeTargetZoomPreviewing={false}
        focusNodeId={null}
        focusNodeInput={false}
        focusSpaceId={null}
        focusSequence={0}
        expandNode={() => undefined}
        focusSpaceInViewport={() => false}
        requestNodeDelete={() => undefined}
        listAgentSessions={async () => []}
        abortDragIfGrabbedWindowGone={() => undefined}
        openExplorerSpaceId={openExplorerSpaceId}
        closeSpaceExplorer={closeSpaceExplorer}
      />
    </CanvasStoreProvider>
  )
}

function space(id: string, nodeIds: string[], withRect: boolean): WorkspaceSpaceState {
  return {
    id,
    name: id,
    directoryPath: '/tmp/repo',
    targetMountId: null,
    labelColor: null,
    nodeIds,
    rect: withRect ? { x: 0, y: 0, width: 600, height: 400 } : null,
  }
}

afterEach(() => {
  calls.order.length = 0
  calls.focusNode.mockReset()
  closeSpaceExplorer.mockReset()
  flow.initialized = false
})

describe('CanvasEffects', () => {
  // The commit point subscribes before the entry places the camera (S8 of #647): layout setups run
  // in call order, so the order of the calls is the order of the setups.
  it('calls the lifecycle bindings in the order the camera needs', () => {
    seedWorkspaceCanvasStore({ workspaceId: A, nodes: createRowNodes(['n1']) })

    render(effects(A))

    expect(calls.order.slice(0, 5)).toEqual([
      'creationActivation',
      'commitPoint',
      'navigation',
      'deleteKey',
      'preview',
    ])
    expect(calls.order).toContain('ptyCompletion')
  })

  describe('the Space rect fill', () => {
    it('gives a Space without a rect the rect of its windows, in one write', () => {
      seedWorkspaceCanvasStore({
        workspaceId: A,
        nodes: createRowNodes(['n1']),
        spaces: [space('s1', ['n1'], false)],
      })
      const writes = vi.fn()
      const stop = useAppStore.subscribe(writes)

      render(effects(A))

      stop()
      expect(useAppStore.getState().workspaces[0]!.spaces[0]!.rect).not.toBeNull()
      expect(writes).toHaveBeenCalledTimes(1)
    })

    it('writes once under StrictMode', () => {
      seedWorkspaceCanvasStore({
        workspaceId: A,
        nodes: createRowNodes(['n1']),
        spaces: [space('s1', ['n1'], false)],
      })
      const writes = vi.fn()
      const stop = useAppStore.subscribe(writes)

      render(<StrictMode>{effects(A)}</StrictMode>)

      stop()
      expect(useAppStore.getState().workspaces[0]!.spaces[0]!.rect).not.toBeNull()
      expect(writes).toHaveBeenCalledTimes(1)
    })
  })

  it('cancels the rename of a Space that leaves the document', () => {
    seedWorkspaceCanvasStore({ workspaceId: A, spaces: [space('s1', [], true)] })
    render(effects(A))
    act(() => probe.ui.startSpaceRename('s1', 'draft'))
    expect(probe.readUi().spaceRename).not.toBeNull()

    act(() => {
      commitCanvasDocument(A, document => ({ ...document, spaces: [] }))
    })

    expect(probe.readUi().spaceRename).toBeNull()
  })

  it('retains in the selection only the windows and Spaces the document still has', () => {
    seedWorkspaceCanvasStore({
      workspaceId: A,
      nodes: createRowNodes(['n1', 'n2']),
      spaces: [space('s1', [], true)],
    })
    render(effects(A))
    act(() => probe.selection.select({ nodeIds: ['n1', 'n2'], spaceIds: ['s1'] }))

    act(() => {
      commitCanvasDocument(A, document => ({
        ...document,
        nodes: document.nodes.filter(node => node.id !== 'n1'),
        spaces: [],
      }))
    })

    expect(probe.readSelection().nodeIds).toEqual(['n2'])
    expect(probe.readSelection().spaceIds).toEqual([])
  })

  it('closes the explorer of a Space the document no longer has, and only then', () => {
    seedWorkspaceCanvasStore({ workspaceId: A, spaces: [space('s1', [], true)] })
    const view = render(effects(A, 's1'))
    expect(closeSpaceExplorer).not.toHaveBeenCalled()

    act(() => {
      commitCanvasDocument(A, document => ({ ...document, spaces: [] }))
    })

    expect(closeSpaceExplorer).toHaveBeenCalledTimes(1)
    view.unmount()
  })

  describe('the created-node focus', () => {
    it('focuses a created window once the canvas can take the camera, and then forgets it', async () => {
      flow.initialized = true
      seedWorkspaceCanvasStore({ workspaceId: A, nodes: createRowNodes(['n1']) })
      render(effects(A))

      act(() => probe.ui.setPendingNodeFocus('n1'))
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 5))
      })

      expect(calls.focusNode).toHaveBeenCalledTimes(1)
      expect(calls.focusNode.mock.calls[0]![1].id).toBe('n1')
      expect(probe.readUi().pendingNodeFocusId).toBeNull()
    })

    // A creation waits for React Flow's pan-zoom instance. A switch away and back must not let it
    // fire late: the pending id belongs to the store of the workspace it was made in.
    it('does not fire after the workspace was left and shown again', async () => {
      seedWorkspaceCanvasStore({ workspaceId: A, nodes: createRowNodes(['n1']) })
      useAppStore.setState({
        workspaces: [
          ...useAppStore.getState().workspaces,
          { ...useAppStore.getState().workspaces[0]!, id: B, nodes: [] },
        ],
      })
      const view = render(effects(A))
      act(() => probe.ui.setPendingNodeFocus('n1'))
      expect(calls.focusNode).not.toHaveBeenCalled()

      view.rerender(effects(B))
      view.rerender(effects(A))
      flow.initialized = true
      view.rerender(effects(A))
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 5))
      })

      expect(calls.focusNode).not.toHaveBeenCalled()
    })
  })
})
