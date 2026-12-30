import React from 'react'
import { act, render } from '@testing-library/react'
import { ReactFlowProvider, type Node, type ReactFlowInstance } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_AGENT_SETTINGS,
  type NodeExpandBehavior,
} from '@contexts/settings/domain/agentSettings'
import { useCanvasCollapseCommands } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/collapse/useCanvasCollapse'
import { WorkspaceCollapseProvider } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/collapse/WorkspaceCollapseProvider'
import {
  useWorkspaceCollapse,
  type WorkspaceCollapseValue,
} from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/collapse/WorkspaceCollapseContext'
import { TERMINAL_LAYOUT_SYNC_EVENT } from '@contexts/workspace/presentation/renderer/components/terminalNode/constants'
import {
  useCanvasSelectionCommands,
  useReadCanvasUi,
} from '@contexts/workspace/presentation/renderer/store/canvasStoreContext'

import { useCanvasCollapseStore } from '@contexts/workspace/presentation/renderer/store/useCanvasCollapseStore'
import type {
  TerminalNodeData,
  WorkspaceSpaceState,
} from '@contexts/workspace/presentation/renderer/types'
import {
  CANVAS_DOCUMENT_WORKSPACE_ID,
  createCanvasDocumentHarness,
  renderCanvasNodeStore,
  type CanvasDocumentHarness,
} from '../../support/canvasDocumentHarness'
import { CanvasStoreTestProvider } from '../../support/canvasStoreTestHarness'
import { setDocumentNodes } from '../../support/documentNodes'

// A collapse action plans from the committed document and writes the nodes and the Spaces in one
// store update (#702, PR 9). The nodes carry the initial size that the node store would otherwise
// add with its first write, so that a plan that changes nothing is a write of nothing.

const WORKSPACE = CANVAS_DOCUMENT_WORKSPACE_ID

// `prepare` sees the document the store holds when it runs.
const motion = vi.hoisted(() => ({
  prepare: vi.fn(),
  readStoreNodes: null as null | (() => unknown[]),
}))
vi.mock(
  '@contexts/workspace/presentation/renderer/components/workspaceCanvas/collapse/useCollapseLayoutMotion',
  () => ({ useCollapseLayoutMotion: () => ({ prepare: motion.prepare, getDelay: () => 0 }) }),
)

// A re-plan inside the write that finds nothing to arrange returns its input, which the write
// leaves as it is. `skipReplan` makes the next planning of the write do that.
const replan = vi.hoisted(() => ({ skip: false, calls: 0 }))
vi.mock(
  '@contexts/workspace/presentation/renderer/utils/canvasCollapseArrange',
  async importOriginal => {
    const actual =
      await importOriginal<
        typeof import('@contexts/workspace/presentation/renderer/utils/canvasCollapseArrange')
      >()
    return {
      ...actual,
      planCollapsedArrangement: (...args: Parameters<typeof actual.planCollapsedArrangement>) => {
        replan.calls += 1
        return replan.skip && replan.calls % 2 === 0
          ? null
          : actual.planCollapsedArrangement(...args)
      },
    }
  },
)

function createNode(id: string, x = 0, y = 0): Node<TerminalNodeData> {
  return {
    id,
    position: { x, y },
    initialWidth: 640,
    initialHeight: 480,
    data: {
      title: id,
      kind: 'terminal',
      sessionId: `${id}-session`,
      width: 640,
      height: 480,
      status: 'running',
      startedAt: null,
      endedAt: null,
      exitCode: null,
      lastError: null,
      scrollback: 'ongoing output',
      agent: null,
      task: null,
      note: null,
      image: null,
      document: null,
      website: null,
    },
  }
}

function createSpace(overrides: Partial<WorkspaceSpaceState> = {}): WorkspaceSpaceState {
  return {
    id: 'space-1',
    name: 'Space 1',
    directoryPath: '/workspace',
    targetMountId: null,
    labelColor: null,
    nodeIds: ['target', 'peer'],
    rect: { x: -40, y: -40, width: 1700, height: 1200 },
    ...overrides,
  }
}

function seedCollapsed(nodeIds: string[], spaceIds: string[] = []) {
  useCanvasCollapseStore.setState({
    workspaces: {
      [WORKSPACE]: {
        collapsedNodeIds: Object.fromEntries(nodeIds.map(id => [id, true as const])),
        collapsedSpaceIds: Object.fromEntries(spaceIds.map(id => [id, true as const])),
      },
    },
  })
}

const setCenter = vi.fn()
const reactFlow = { setCenter } as unknown as ReactFlowInstance<Node<TerminalNodeData>>
let behavior: NodeExpandBehavior = DEFAULT_AGENT_SETTINGS.nodeExpandBehavior

// The canvas's collapse as it is mounted: Inner's commands hook, and the real provider that
// subscribes to the collapse store and the document and builds the context the leaves read. The
// assertions read the context value and call the commands through it, as the leaves do.
const mounted = {
  context: null as null | WorkspaceCollapseValue,
  expandNode: null as unknown,
  commands: null as null | ReturnType<typeof useCanvasCollapseCommands>,
  readUi: null as null | ReturnType<typeof useReadCanvasUi>,
}

function CollapseValue(): null {
  mounted.context = useWorkspaceCollapse()
  return null
}

function CollapseUnderTest({ workspaceId }: { workspaceId: string }): React.JSX.Element {
  const commands = useCanvasCollapseCommands({
    workspaceId,
    reactFlow,
    focusNodeTargetZoom: 0.85,
    nodeExpandBehavior: behavior,
  })
  mounted.expandNode = commands.expandNode
  mounted.commands = commands
  mounted.readUi = useReadCanvasUi()
  return (
    <WorkspaceCollapseProvider workspaceId={workspaceId} commands={commands}>
      <CollapseValue />
    </WorkspaceCollapseProvider>
  )
}

function useActions() {
  return { selection: useCanvasSelectionCommands() }
}

function renderActions({
  nodes = [createNode('target'), createNode('peer', 200)],
  spaces = [],
  collapsed = ['target'],
  collapsedSpaces = [],
  expandBehavior = DEFAULT_AGENT_SETTINGS.nodeExpandBehavior,
}: {
  nodes?: Node<TerminalNodeData>[]
  spaces?: WorkspaceSpaceState[]
  collapsed?: string[]
  collapsedSpaces?: string[]
  expandBehavior?: NodeExpandBehavior
} = {}) {
  behavior = expandBehavior
  const harness = createCanvasDocumentHarness({ nodes, spaces })
  motion.readStoreNodes = () => harness.readStoreDocument().nodes
  seedCollapsed(collapsed, collapsedSpaces)
  const view = renderCanvasNodeStore(harness, { extend: useActions })
  const collapseTree = (workspaceId = harness.workspaceId) => (
    <CanvasStoreTestProvider workspaceId={workspaceId}>
      <ReactFlowProvider>
        <CollapseUnderTest workspaceId={workspaceId} />
      </ReactFlowProvider>
    </CanvasStoreTestProvider>
  )
  const collapseView = render(collapseTree())
  harness.notifications.mockClear()
  return {
    harness,
    view,
    rerenderCollapse: (workspaceId?: string) => collapseView.rerender(collapseTree(workspaceId)),
    originalNodes: nodes,
    collapse: () => ({
      ...mounted.context!,
      expandNode: mounted.expandNode as (id: string) => Node<TerminalNodeData> | undefined,
    }),
    stored: () => harness.readStoreDocument(),
    storedNode: (id: string) => harness.readStoreDocument().nodes.find(node => node.id === id)!,
  }
}

const layoutSyncs = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  replan.skip = false
  replan.calls = 0
  window.addEventListener(TERMINAL_LAYOUT_SYNC_EVENT, layoutSyncs)
})

afterEach(() => {
  window.removeEventListener(TERMINAL_LAYOUT_SYNC_EVENT, layoutSyncs)
  useCanvasCollapseStore.setState({ workspaces: {} })
  localStorage.removeItem('opencove:canvas-collapse:v1')
})

// The store may hold the node as the canvas decorated it, so identity is that of its parts.
function expectUnmoved(stored: Node<TerminalNodeData>, original: Node<TerminalNodeData>) {
  expect(stored.position).toBe(original.position)
  expect(stored.data).toBe(original.data)
}

function expectNothingWritten(harness: CanvasDocumentHarness) {
  expect(harness.notifications).not.toHaveBeenCalled()
  expect(harness.flush).not.toHaveBeenCalled()
}

describe('collapsed window expansion actions', () => {
  it('uses the default resize layout in place, pushes its peer and retains runtime data', () => {
    const actions = renderActions()
    act(() => actions.collapse().toggleNode('target'))
    const [target, peer] = actions.stored().nodes
    expect(target.position).toEqual(actions.originalNodes[0].position)
    expect(peer.position).not.toEqual(actions.originalNodes[1].position)
    expect(
      peer.position.x >= target.position.x + target.data.width ||
        peer.position.y >= target.position.y + target.data.height,
    ).toBe(true)
    expect(target.data).toBe(actions.originalNodes[0].data)
    expect(peer.data).toBe(actions.originalNodes[1].data)
    expect(actions.originalNodes[1].position).toEqual({ x: 200, y: 0 })
    expect(actions.collapse().collapsedNodeIds.target).toBeUndefined()
    // The layout never asks the terminals to re-fit, and the nodes and the Spaces arrive together.
    expect(layoutSyncs).not.toHaveBeenCalled()
    expect(actions.harness.notifications).toHaveBeenCalledTimes(1)
    expect(actions.harness.flush).toHaveBeenCalledOnce()
    expect(setCenter).not.toHaveBeenCalled()
  })

  it('reveals into nearby free space and focuses the relocated target rather than its old position', () => {
    const actions = renderActions({ expandBehavior: 'find-space' })
    // The write runs on the committed nodes, which hold no canvas-only field (S7); a peer that does
    // not move keeps its value, and the canvas view of it is that node with the flags derived.
    const canvasPeer = actions.view.result.current.canvasState.flowNodes[1]
    act(() => actions.collapse().revealNode('target'))
    const [target, peer] = actions.stored().nodes
    expect(target.position).not.toEqual(actions.originalNodes[0].position)
    expectUnmoved(peer, actions.originalNodes[1])
    expect(peer.selected).toBeUndefined()
    expect(peer.dragHandle).toBeUndefined()
    expect(canvasPeer).toEqual({ ...peer, selected: false, dragHandle: canvasPeer.dragHandle })
    expect(target.data).toBe(actions.originalNodes[0].data)
    expect(setCenter).toHaveBeenCalledWith(
      target.position.x + target.data.width / 2,
      target.position.y + target.data.height / 2,
      expect.objectContaining({ zoom: 0.85 }),
    )
    expect(actions.collapse().collapsedNodeIds.target).toBeUndefined()
  })

  it('ignores actions for a node that was deleted after the collapsed view was saved', () => {
    const actions = renderActions({ nodes: [createNode('peer', 200)] })
    const before = useCanvasCollapseStore.getState().workspaces[WORKSPACE]
    act(() => {
      actions.collapse().toggleNode('target')
      actions.collapse().revealNode('target')
      expect(actions.collapse().expandNode('target')).toBeUndefined()
    })
    expectNothingWritten(actions.harness)
    expect(setCenter).not.toHaveBeenCalled()
    expect(motion.prepare).not.toHaveBeenCalled()
    expect(useCanvasCollapseStore.getState().workspaces[WORKSPACE]).toBe(before)
  })

  it('does not re-layout or flush an already expanded window when revealed again', () => {
    const actions = renderActions({ expandBehavior: 'find-space' })
    act(() => actions.collapse().revealNode('target'))
    const expandedNodes = actions.stored().nodes
    actions.harness.notifications.mockClear()
    actions.harness.flush.mockClear()
    act(() => actions.collapse().revealNode('target'))
    expect(actions.stored().nodes).toBe(expandedNodes)
    expectNothingWritten(actions.harness)
    expect(setCenter).toHaveBeenCalledTimes(2)
  })

  it('honors a settings change before the next toggle and focuses the relocated window', () => {
    const actions = renderActions()
    behavior = 'find-space'
    actions.view.rerender()
    act(() => actions.rerenderCollapse())
    const canvasPeer = actions.view.result.current.canvasState.flowNodes[1]
    act(() => actions.collapse().toggleNode('target'))
    const [target, peer] = actions.stored().nodes
    expect(target.position).not.toEqual(actions.originalNodes[0].position)
    expectUnmoved(peer, actions.originalNodes[1])
    expect(peer.selected).toBeUndefined()
    expect(canvasPeer).toEqual({ ...peer, selected: false, dragHandle: canvasPeer.dragHandle })
    expect(setCenter).toHaveBeenCalledWith(
      target.position.x + target.data.width / 2,
      target.position.y + target.data.height / 2,
      expect.objectContaining({ zoom: 0.85 }),
    )
  })

  it('writes the layout once and flushes only because the disclosure changed', () => {
    const actions = renderActions()
    act(() => {
      expect(actions.collapse().expandNode('target')).toBeDefined()
    })
    expect(actions.harness.notifications).toHaveBeenCalledTimes(1)
    expect(actions.harness.flush).toHaveBeenCalledTimes(1)
  })

  it('returns the node of the layout it wrote', () => {
    const actions = renderActions({ expandBehavior: 'find-space' })
    let returned: Node<TerminalNodeData> | undefined
    act(() => {
      returned = actions.collapse().expandNode('target')
    })
    expect(returned?.position).toEqual(actions.storedNode('target').position)
  })

  it('expands a node that another writer added to the store in the same call', () => {
    const actions = renderActions({ collapsed: ['target', 'late'] })
    let returned: Node<TerminalNodeData> | undefined
    act(() => {
      setDocumentNodes(actions.harness.workspaceId, [
        ...actions.stored().nodes,
        createNode('late', 0, 600),
      ])
      returned = actions.collapse().expandNode('late')
    })
    expect(returned?.id).toBe('late')
    expect(useCanvasCollapseStore.getState().workspaces[WORKSPACE].collapsedNodeIds.late).toBe(
      undefined,
    )
    // The replace, and then the expansion.
    expect(actions.harness.notifications).toHaveBeenCalledTimes(2)
  })

  // The selection is the slice's and the view's: a layout write moves the node, stores no flag for
  // it, and the view still shows the selected window as selected (S7).
  it('moves a selected window without storing its selection', () => {
    const actions = renderActions()
    act(() => actions.view.result.current.selection.setNodeIds(['peer']))
    expect(actions.storedNode('peer').selected).toBeUndefined()
    expect(actions.view.result.current.canvasState.flowNodes[1].selected).toBe(true)
    act(() => actions.collapse().expandNode('target'))
    const peer = actions.storedNode('peer')
    expect(peer.position).not.toEqual({ x: 200, y: 0 })
    expect(peer.selected).toBeUndefined()
    const shown = actions.view.result.current.canvasState.flowNodes[1]
    expect(shown.position).toEqual(peer.position)
    expect(shown.selected).toBe(true)
  })

  it('prepares the motion before the write, with the planned layout', () => {
    const actions = renderActions()
    const before = actions.stored().nodes
    let seenBeforeWrite: unknown[] | null = null
    motion.prepare.mockImplementation(() => {
      seenBeforeWrite = motion.readStoreNodes?.() ?? null
    })
    act(() => actions.collapse().expandNode('target'))
    expect(motion.prepare).toHaveBeenCalledTimes(1)
    expect(seenBeforeWrite).toBe(before)
    const [kind, plannedNodes] = motion.prepare.mock.calls[0] as [string, Node<TerminalNodeData>[]]
    expect(kind).toBe('expand')
    expect(plannedNodes.map(node => node.position)).toEqual(
      actions.stored().nodes.map(node => node.position),
    )
  })

  describe('that change only the disclosure', () => {
    it('toggling an expanded window collapses it: one flush, no write', () => {
      const actions = renderActions({ collapsed: [] })
      act(() => actions.collapse().toggleNode('target'))
      expect(actions.harness.notifications).not.toHaveBeenCalled()
      expect(actions.harness.flush).toHaveBeenCalledTimes(1)
      expect(useCanvasCollapseStore.getState().workspaces[WORKSPACE].collapsedNodeIds.target).toBe(
        true,
      )
      expect(layoutSyncs).not.toHaveBeenCalled()
    })

    // A write of an unchanged layout would still add the initial sizes the nodes lack, so only the
    // decision before the write keeps this one from writing.
    it('revealing an expanded window writes nothing, whether or not its node has initial sizes', () => {
      const unsized = [createNode('target'), createNode('peer', 200)].map(
        ({ initialWidth: _w, initialHeight: _h, ...node }) => node,
      )
      const actions = renderActions({ nodes: unsized, collapsed: [] })
      act(() => actions.collapse().revealNode('target'))
      expectNothingWritten(actions.harness)
    })

    it('revealing an expanded window writes nothing and flushes nothing', () => {
      const actions = renderActions({ collapsed: [] })
      act(() => actions.collapse().revealNode('target'))
      expectNothingWritten(actions.harness)
      expect(motion.prepare).not.toHaveBeenCalled()
      expect(setCenter).toHaveBeenCalledTimes(1)
    })

    // A collapsed Space is a legacy form that the hook migrates away after a render, so the
    // store is written in the same call as the reveal.
    it('revealing a window of a collapsed Space opens the Space with one flush and no write', () => {
      const actions = renderActions({ spaces: [createSpace()], collapsed: [] })
      act(() => {
        seedCollapsed([], ['space-1'])
        actions.collapse().revealNode('target')
      })
      expect(actions.harness.notifications).not.toHaveBeenCalled()
      expect(actions.harness.flush).toHaveBeenCalledTimes(1)
      expect(useCanvasCollapseStore.getState().workspaces[WORKSPACE]).toEqual({
        collapsedNodeIds: {},
        collapsedSpaceIds: {},
      })
    })
  })
})

describe('collapse and arrange, and its undo', () => {
  // Cards are arranged in the Space's own corner, so windows that sit elsewhere in it move.
  function arrangedSpace() {
    return renderActions({
      nodes: [createNode('target', 300, 300), createNode('peer', 900, 500)],
      spaces: [createSpace()],
      collapsed: [],
    })
  }

  it('writes the nodes and the Spaces in one store update, flushes once and syncs no layout', () => {
    const actions = arrangedSpace()
    act(() => actions.collapse().collapseAndArrange('space-1'))
    expect(actions.storedNode('target').position).not.toEqual({ x: 300, y: 300 })
    expect(actions.harness.notifications).toHaveBeenCalledTimes(1)
    expect(actions.harness.flush).toHaveBeenCalledTimes(1)
    expect(layoutSyncs).not.toHaveBeenCalled()
    expect(
      Object.keys(useCanvasCollapseStore.getState().workspaces[WORKSPACE].collapsedNodeIds).sort(),
    ).toEqual(['peer', 'target'])
  })

  // The flush ends the operation, explicitly, because the collapse state it stores is persisted next
  // to the document: the write that follows may change nothing.
  it('flushes once, after the collapse state is stored, when the re-plan in the write returns its input', () => {
    const actions = arrangedSpace()
    replan.skip = true

    act(() => actions.collapse().collapseAndArrange('space-1'))

    expect(actions.harness.notifications).not.toHaveBeenCalled()
    expect(actions.harness.flush).toHaveBeenCalledTimes(1)
    expect(
      Object.keys(useCanvasCollapseStore.getState().workspaces[WORKSPACE].collapsedNodeIds).sort(),
    ).toEqual(['peer', 'target'])
  })

  it('undoes in one store update and brings the geometry and the disclosure back', () => {
    const actions = arrangedSpace()
    const original = actions.stored()
    act(() => actions.collapse().collapseAndArrange('space-1'))
    actions.harness.notifications.mockClear()
    actions.harness.flush.mockClear()

    act(() => actions.collapse().undoArrange('space-1'))

    const restored = actions.stored()
    expect(restored.nodes.map(node => node.position)).toEqual(
      original.nodes.map(node => node.position),
    )
    expect(restored.spaces.map(space => space.rect)).toEqual(
      original.spaces.map(space => space.rect),
    )
    expect(useCanvasCollapseStore.getState().workspaces[WORKSPACE].collapsedNodeIds).toEqual({})
    expect(actions.harness.notifications).toHaveBeenCalledTimes(1)
    expect(actions.harness.flush).toHaveBeenCalledTimes(1)
    expect(layoutSyncs).not.toHaveBeenCalled()
    expect(actions.collapse().canUndoArrange('space-1')).toBe(false)
  })

  // #982: the runs in a Space reorder its cards, so a second press can move them. Its undo entry
  // used to replace the first one with the arranged layout, and the original was lost.
  it('undoes to the layout from before the first press after an Agent changed state between two', () => {
    const actions = arrangedSpace()
    const original = actions.stored()
    act(() => actions.collapse().collapseAndArrange('space-1'))
    const arranged = actions.storedNode('peer').position
    act(() =>
      setDocumentNodes(
        WORKSPACE,
        actions
          .stored()
          .nodes.map(node =>
            node.id === 'peer' ? { ...node, data: { ...node.data, status: 'failed' } } : node,
          ),
      ),
    )
    act(() => actions.collapse().collapseAndArrange('space-1'))
    expect(actions.storedNode('peer').position).not.toEqual(arranged)

    act(() => actions.collapse().undoArrange('space-1'))

    const restored = actions.stored()
    expect(restored.nodes.map(node => node.position)).toEqual(
      original.nodes.map(node => node.position),
    )
    expect(restored.spaces.map(space => space.rect)).toEqual(
      original.spaces.map(space => space.rect),
    )
    expect(useCanvasCollapseStore.getState().workspaces[WORKSPACE].collapsedNodeIds).toEqual({})
  })

  it('starts a new entry at a layout the user changed after the last press', () => {
    const actions = arrangedSpace()
    act(() => actions.collapse().collapseAndArrange('space-1'))
    const moved = { x: 700, y: 640 }
    act(() =>
      setDocumentNodes(
        WORKSPACE,
        actions
          .stored()
          .nodes.map(node => (node.id === 'target' ? { ...node, position: moved } : node)),
      ),
    )
    const peer = actions.storedNode('peer').position

    act(() => actions.collapse().collapseAndArrange('space-1'))
    act(() => actions.collapse().undoArrange('space-1'))

    expect(actions.storedNode('target').position).toEqual(moved)
    expect(actions.storedNode('peer').position).toEqual(peer)
  })

  it('writes nothing, flushes nothing and keeps the entry when pressed again with nothing changed', () => {
    const actions = arrangedSpace()
    act(() => actions.collapse().collapseAndArrange('space-1'))
    const entry = mounted.readUi!().collapseUndo.get('space-1')
    actions.harness.notifications.mockClear()
    actions.harness.flush.mockClear()

    act(() => actions.collapse().collapseAndArrange('space-1'))

    expect(actions.harness.notifications).not.toHaveBeenCalled()
    expect(actions.harness.flush).not.toHaveBeenCalled()
    expect(mounted.readUi!().collapseUndo.get('space-1')).toBe(entry)
  })

  // `canUndoArrange` cannot tell: once the layout has been restored it is false whatever the history
  // holds, so the entry itself is read from the slice.
  it('discards the undo entry of the Space it undid', () => {
    const actions = arrangedSpace()
    act(() => actions.collapse().collapseAndArrange('space-1'))
    expect(mounted.readUi!().collapseUndo.has('space-1')).toBe(true)

    act(() => actions.collapse().undoArrange('space-1'))

    expect(mounted.readUi!().collapseUndo.has('space-1')).toBe(false)
  })

  // #821 item 4: the undo history is the `ui` slice's, and `undoArrange` reads it when it runs, so
  // recording an entry changes the identity of no command and renders the hook's caller no more.
  it('keeps the identity of the commands when the undo history changes', () => {
    const actions = arrangedSpace()
    const before = mounted.commands!
    const undoBefore = before.undoArrange

    act(() => actions.collapse().collapseAndArrange('space-1'))

    expect(actions.collapse().canUndoArrange('space-1')).toBe(true)
    expect(mounted.commands).toBe(before)
    expect(mounted.commands!.undoArrange).toBe(undoBefore)
    act(() => actions.collapse().undoArrange('space-1'))
    expect(mounted.commands).toBe(before)
  })

  // The store is recreated on a switch, so the history of A is gone when A is shown again: the
  // reset effect that used to clear it is deleted.
  it('has no undo entry when the workspace is shown again after a switch away and back', () => {
    const actions = arrangedSpace()
    act(() => actions.collapse().collapseAndArrange('space-1'))
    expect(actions.collapse().canUndoArrange('space-1')).toBe(true)

    act(() => actions.rerenderCollapse('workspace-other'))
    act(() => actions.rerenderCollapse())

    expect(actions.collapse().canUndoArrange('space-1')).toBe(false)
    act(() => actions.collapse().undoArrange('space-1'))
    expect(actions.harness.flush).toHaveBeenCalledTimes(1)
  })

  it('shows the selection through the arrange and the undo, and stores none', () => {
    const actions = arrangedSpace()
    const selectedIds = () =>
      actions.view.result.current.canvasState.flowNodes
        .filter(node => node.selected)
        .map(node => node.id)
    act(() => actions.view.result.current.selection.setNodeIds(['target']))
    expect(selectedIds()).toEqual(['target'])
    act(() => actions.collapse().collapseAndArrange('space-1'))
    expect(selectedIds()).toEqual(['target'])

    // The canvas selects the other window while the arrange is on.
    act(() => actions.view.result.current.selection.setNodeIds(['peer']))
    expect(selectedIds()).toEqual(['peer'])
    act(() => actions.collapse().undoArrange('space-1'))

    expect(selectedIds()).toEqual(['peer'])
    actions.stored().nodes.forEach(node => {
      expect(node.selected).toBeUndefined()
      expect(node.dragHandle).toBeUndefined()
    })
  })

  it('prepares the motion before each write, with the planned layout', () => {
    const actions = arrangedSpace()
    const calls: Array<{ kind: string; seen: unknown[] | null }> = []
    motion.prepare.mockImplementation((kind: string) => {
      calls.push({ kind, seen: motion.readStoreNodes?.() ?? null })
    })

    const beforeArrange = actions.stored().nodes
    act(() => actions.collapse().collapseAndArrange('space-1'))
    const arranged = actions.stored().nodes
    act(() => actions.collapse().undoArrange('space-1'))

    expect(calls.map(call => call.kind)).toEqual(['arrange', 'restore'])
    expect(calls[0].seen).toBe(beforeArrange)
    expect(calls[1].seen).toBe(arranged)
    const [, plannedArrange] = motion.prepare.mock.calls[0] as [string, Node<TerminalNodeData>[]]
    expect(plannedArrange.map(node => node.position)).toEqual(arranged.map(node => node.position))
    const [, plannedRestore] = motion.prepare.mock.calls[1] as [string, Node<TerminalNodeData>[]]
    expect(plannedRestore.map(node => node.position)).toEqual(
      actions.stored().nodes.map(node => node.position),
    )
  })

  it('does nothing for a Space without a rect: no write, no flush, no undo entry', () => {
    const actions = renderActions({
      nodes: [createNode('target', 300, 300)],
      spaces: [createSpace({ rect: null, nodeIds: ['target'] })],
      collapsed: [],
    })
    const before = useCanvasCollapseStore.getState().workspaces[WORKSPACE]
    act(() => actions.collapse().collapseAndArrange('space-1'))
    expectNothingWritten(actions.harness)
    expect(motion.prepare).not.toHaveBeenCalled()
    expect(useCanvasCollapseStore.getState().workspaces[WORKSPACE]).toBe(before)
    expect(actions.collapse().canUndoArrange('space-1')).toBe(false)
    act(() => actions.collapse().undoArrange('space-1'))
    expectNothingWritten(actions.harness)
  })

  it('does nothing when there is nothing to undo', () => {
    const actions = arrangedSpace()
    const before = useCanvasCollapseStore.getState().workspaces[WORKSPACE]
    act(() => actions.collapse().undoArrange('space-1'))
    expectNothingWritten(actions.harness)
    expect(motion.prepare).not.toHaveBeenCalled()
    expect(useCanvasCollapseStore.getState().workspaces[WORKSPACE]).toBe(before)
  })

  // A newer layout than the snapshot's makes the undo a no-op that still flushes.
  it('writes nothing but flushes once when the layout changed since the snapshot', () => {
    const actions = arrangedSpace()
    act(() => actions.collapse().collapseAndArrange('space-1'))
    act(() => {
      setDocumentNodes(
        actions.harness.workspaceId,
        actions.stored().nodes.map(node => ({ ...node, position: { x: 5000, y: 5000 } })),
      )
    })
    actions.harness.notifications.mockClear()
    actions.harness.flush.mockClear()

    act(() => actions.collapse().undoArrange('space-1'))

    expect(actions.harness.notifications).not.toHaveBeenCalled()
    expect(actions.harness.flush).toHaveBeenCalledTimes(1)
    expect(actions.storedNode('target').position).toEqual({ x: 5000, y: 5000 })
  })
})
