import React, { useLayoutEffect } from 'react'
import { act, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  useWorkspaceCollapse,
  type WorkspaceCollapseValue,
} from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/collapse/WorkspaceCollapseContext'
import { WorkspaceCollapseProvider } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/collapse/WorkspaceCollapseProvider'
import type { CanvasCollapseCommands } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/collapse/useCanvasCollapse'
import type { CanvasUiCommands } from '../../../src/contexts/workspace/presentation/renderer/store/canvasStore.ui'
import {
  CanvasStoreProvider,
  useCanvasUiCommands,
} from '../../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext'
import { useCanvasCollapseStore } from '../../../src/contexts/workspace/presentation/renderer/store/useCanvasCollapseStore'
import { commitCanvasDocument } from '../../../src/contexts/workspace/presentation/renderer/store/workspaceDocumentCommands'
import {
  planCollapsedArrangement,
  type CollapseArrangeSnapshot,
} from '../../../src/contexts/workspace/presentation/renderer/utils/canvasCollapseArrange'
import { EMPTY_CANVAS_COLLAPSE } from '../../../src/contexts/workspace/presentation/renderer/utils/canvasCollapse'
import { createRowNodes, createSpace } from '../../support/canvasSelectionFixtures'
import { seedWorkspaceCanvasStore } from '../../support/workspaceCanvasStoreHarness'

// S9 of #647: the provider subscribes to the collapse store and the document and builds the
// context value; Inner calls only the commands.
const WORKSPACE = 'workspace-1'

const noop = (): void => undefined
function commands(overrides: Partial<CanvasCollapseCommands> = {}): CanvasCollapseCommands {
  return {
    toggleNode: noop,
    revealNode: noop,
    expandNode: () => undefined,
    collapseAndArrange: noop,
    undoArrange: noop,
    getMotionDelay: () => 0,
    ...overrides,
  }
}

let seen: WorkspaceCollapseValue | null = null
function Reader(): null {
  seen = useWorkspaceCollapse()
  return null
}

// The undo history is the `ui` slice's (#821 item 4), so a row that needs an entry records it there
// where it used to pass `undoHistory` to the commands.
function RecordUndo({
  snapshots,
}: {
  snapshots: ReadonlyMap<string, CollapseArrangeSnapshot>
}): null {
  const ui = useCanvasUiCommands()
  useLayoutEffect(() => {
    snapshots.forEach((snapshot, spaceId) => ui.recordCollapseUndo(spaceId, snapshot))
  }, [snapshots, ui])
  return null
}

function mount(
  overrides: Partial<CanvasCollapseCommands> = {},
  undoSnapshots: ReadonlyMap<string, CollapseArrangeSnapshot> = new Map(),
) {
  return render(
    <CanvasStoreProvider workspaceId={WORKSPACE}>
      <RecordUndo snapshots={undoSnapshots} />
      <WorkspaceCollapseProvider workspaceId={WORKSPACE} commands={commands(overrides)}>
        <Reader />
      </WorkspaceCollapseProvider>
    </CanvasStoreProvider>,
  )
}

afterEach(() => {
  seen = null
  useCanvasCollapseStore.setState({ workspaces: {} })
  localStorage.removeItem('opencove:canvas-collapse:v1')
})

describe('WorkspaceCollapseProvider', () => {
  it('builds the context value the leaves read: the state, the workspace, the document and the actions', () => {
    seedWorkspaceCanvasStore({ workspaceId: WORKSPACE, nodes: createRowNodes(['a']) })
    mount()

    expect(seen?.workspaceId).toBe(WORKSPACE)
    expect(Object.keys(seen!).sort()).toEqual(
      [
        'canUndoArrange',
        'collapseAndArrange',
        'collapsedNodeIds',
        'collapsedSpaceIds',
        'getMotionDelay',
        'nodes',
        'revealNode',
        'spaces',
        'toggleNode',
        'undoArrange',
        'workspaceId',
      ].sort(),
    )
  })

  it('subscribes to the document: a write renders the nodes and the Spaces it changed', () => {
    seedWorkspaceCanvasStore({ workspaceId: WORKSPACE, nodes: createRowNodes(['a']) })
    mount()
    expect(seen?.nodes.map(node => node.id)).toEqual(['a'])
    expect(seen?.spaces).toEqual([])

    act(() => {
      commitCanvasDocument(WORKSPACE, document => ({
        ...document,
        nodes: createRowNodes(['a', 'b']),
        spaces: [createSpace('s1', { x: 0, y: 0, width: 900, height: 400 }, ['a'])],
      }))
    })

    expect(seen?.nodes.map(node => node.id)).toEqual(['a', 'b'])
    expect(seen?.spaces.map(space => space.id)).toEqual(['s1'])
  })

  it('subscribes to the collapse store', () => {
    seedWorkspaceCanvasStore({ workspaceId: WORKSPACE, nodes: createRowNodes(['a']) })
    mount()
    expect(seen?.collapsedNodeIds).toEqual({})

    act(() => {
      useCanvasCollapseStore.getState().update(WORKSPACE, current => ({
        ...current,
        collapsedNodeIds: { a: true },
      }))
    })

    expect(seen?.collapsedNodeIds).toEqual({ a: true })
  })

  it('moves the legacy collapse of a Space onto its windows, in the value and in the store', () => {
    seedWorkspaceCanvasStore({
      workspaceId: WORKSPACE,
      nodes: createRowNodes(['a', 'b']),
      spaces: [createSpace('s1', { x: 0, y: 0, width: 900, height: 400 }, ['a'])],
    })
    useCanvasCollapseStore.setState({
      workspaces: { [WORKSPACE]: { collapsedNodeIds: {}, collapsedSpaceIds: { s1: true } } },
    })

    mount()

    expect(seen?.collapsedNodeIds).toEqual({ a: true })
    expect(seen?.collapsedSpaceIds).toEqual({})
    expect(useCanvasCollapseStore.getState().workspaces[WORKSPACE]).toEqual({
      collapsedNodeIds: { a: true },
      collapsedSpaceIds: {},
    })
  })

  it('does not write the collapse store when there is nothing to move', () => {
    seedWorkspaceCanvasStore({ workspaceId: WORKSPACE, nodes: createRowNodes(['a']) })
    const write = vi.fn()
    const stop = useCanvasCollapseStore.subscribe(write)

    mount()

    stop()
    expect(write).not.toHaveBeenCalled()
  })

  describe('canUndoArrange', () => {
    function arranged() {
      const nodes = createRowNodes(['a', 'b'])
      const spaces = [createSpace('s1', { x: -40, y: -40, width: 1700, height: 700 }, ['a', 'b'])]
      const plan = planCollapsedArrangement('s1', nodes, spaces, EMPTY_CANVAS_COLLAPSE)
      return { nodes, spaces, plan }
    }

    it('is true for a Space whose arrangement can be restored, and false for another', () => {
      const { nodes, spaces, plan } = arranged()
      expect(plan).not.toBeNull()
      seedWorkspaceCanvasStore({ workspaceId: WORKSPACE, nodes, spaces })
      useCanvasCollapseStore.setState({ workspaces: { [WORKSPACE]: plan!.state } })
      // The document is the one the arrangement left.
      act(() => {
        commitCanvasDocument(WORKSPACE, document => ({
          ...document,
          nodes: plan!.nodes,
          spaces: plan!.spaces,
        }))
      })

      mount({}, new Map([['s1', plan!.snapshot]]))

      expect(seen?.canUndoArrange('s1')).toBe(true)
      expect(seen?.canUndoArrange('other')).toBe(false)
    })

    // #821 item 4: the history is the `ui` slice's, and the provider subscribes to it.
    it('reads the history from the ui slice and follows an entry that is recorded or discarded', () => {
      const { nodes, spaces, plan } = arranged()
      seedWorkspaceCanvasStore({ workspaceId: WORKSPACE, nodes, spaces })
      useCanvasCollapseStore.setState({ workspaces: { [WORKSPACE]: plan!.state } })
      act(() => {
        commitCanvasDocument(WORKSPACE, document => ({
          ...document,
          nodes: plan!.nodes,
          spaces: plan!.spaces,
        }))
      })
      let uiCommands: CanvasUiCommands | null = null
      function Commands(): null {
        uiCommands = useCanvasUiCommands()
        return null
      }
      render(
        <CanvasStoreProvider workspaceId={WORKSPACE}>
          <Commands />
          <WorkspaceCollapseProvider workspaceId={WORKSPACE} commands={commands()}>
            <Reader />
          </WorkspaceCollapseProvider>
        </CanvasStoreProvider>,
      )
      expect(seen?.canUndoArrange('s1')).toBe(false)

      act(() => uiCommands!.recordCollapseUndo('s1', plan!.snapshot))
      expect(seen?.canUndoArrange('s1')).toBe(true)

      act(() => uiCommands!.discardCollapseUndo('s1'))
      expect(seen?.canUndoArrange('s1')).toBe(false)
    })

    it('is false without a history entry', () => {
      seedWorkspaceCanvasStore({ workspaceId: WORKSPACE, nodes: createRowNodes(['a']) })
      mount()
      expect(seen?.canUndoArrange('s1')).toBe(false)
    })
  })
})
