import { describe, expect, it, vi } from 'vitest'
import { createCanvasStore } from './canvasStore'

// S9 of #647 (PR 2): the drag-surface mode, the marquee session and the node drag gesture live in
// the canvas store, written by named commands. Each one notifies once per change and nobody for an
// equal write.
describe('canvas store, S9 gesture and selection state', () => {
  describe('the drag-surface mode of the selection', () => {
    it('starts false', () => {
      const { api } = createCanvasStore()

      expect(api.getState().selection.dragSurfaceMode).toBe(false)
    })

    it('select writes the ids and the mode in one notification', () => {
      const { api, commands } = createCanvasStore()
      const listener = vi.fn()
      api.subscribe(listener)

      commands.selection.select({ nodeIds: ['n1', 'n2'], spaceIds: ['s1'], dragSurfaceMode: true })

      expect(listener).toHaveBeenCalledTimes(1)
      expect(api.getState().selection).toMatchObject({
        nodeIds: ['n1', 'n2'],
        spaceIds: ['s1'],
        dragSurfaceMode: true,
      })
    })

    it('select without a mode keeps the stored one', () => {
      const { api, commands } = createCanvasStore()
      commands.selection.select({ nodeIds: ['n1'], spaceIds: [], dragSurfaceMode: true })

      commands.selection.select({ nodeIds: ['n2'], spaceIds: [] })

      expect(api.getState().selection.dragSurfaceMode).toBe(true)
    })

    it('notifies when only the mode changes, and nobody for an equal select', () => {
      const { api, commands } = createCanvasStore()
      commands.selection.select({ nodeIds: ['n1'], spaceIds: [], dragSurfaceMode: false })
      const listener = vi.fn()
      api.subscribe(listener)

      commands.selection.select({ nodeIds: ['n1'], spaceIds: [], dragSurfaceMode: false })
      expect(listener).not.toHaveBeenCalled()

      commands.selection.select({ nodeIds: ['n1'], spaceIds: [], dragSurfaceMode: true })
      expect(listener).toHaveBeenCalledTimes(1)
    })

    it('clear sets the mode to false with the ids, in one notification', () => {
      const { api, commands } = createCanvasStore()
      commands.selection.select({ nodeIds: ['n1'], spaceIds: [], dragSurfaceMode: true })
      const listener = vi.fn()
      api.subscribe(listener)

      commands.selection.clear()

      expect(listener).toHaveBeenCalledTimes(1)
      expect(api.getState().selection).toMatchObject({
        nodeIds: [],
        spaceIds: [],
        dragSurfaceMode: false,
      })
    })

    it('setNodeIds, setSpaceIds and retain keep the mode unless a writer passes one', () => {
      const { api, commands } = createCanvasStore()
      commands.selection.select({ nodeIds: ['n1', 'n2'], spaceIds: ['s1'], dragSurfaceMode: true })

      commands.selection.setNodeIds(['n1'])
      commands.selection.setSpaceIds(['s1', 's2'])
      commands.selection.retain({ nodeIds: new Set(['n1']), spaceIds: new Set(['s1']) })
      expect(api.getState().selection.dragSurfaceMode).toBe(true)

      const listener = vi.fn()
      api.subscribe(listener)
      commands.selection.setSpaceIds(['s1'], { dragSurfaceMode: false })
      expect(listener).toHaveBeenCalledTimes(1)
      expect(api.getState().selection.dragSurfaceMode).toBe(false)

      commands.selection.setNodeIds(['n1', 'n3'], { dragSurfaceMode: true })
      expect(listener).toHaveBeenCalledTimes(2)
      expect(api.getState().selection.dragSurfaceMode).toBe(true)
    })

    it('starts a new store with the mode off', () => {
      const first = createCanvasStore()
      first.commands.selection.select({ nodeIds: ['n1'], spaceIds: [], dragSurfaceMode: true })

      expect(createCanvasStore().api.getState().selection.dragSurfaceMode).toBe(false)
    })
  })

  describe('the marquee session', () => {
    const session = {
      startX: 10,
      startY: 20,
      currentX: 10,
      currentY: 20,
      pointerId: 1,
      toggleSelection: false,
      selectedNodeIdsAtStart: ['n1'],
      selectedSpaceIdsAtStart: [],
      startSpaceId: null,
      phase: 'active' as const,
    }

    it('starts with none', () => {
      const { api } = createCanvasStore()

      expect(api.getState().interaction.selectionDraft).toBeNull()
    })

    it('goes active, then settling, then none, one notification each', () => {
      const { api, commands } = createCanvasStore()
      const phases: Array<string | undefined> = []
      api.subscribe(state => phases.push(state.interaction.selectionDraft?.phase))

      commands.interaction.startSelectionDraft(session)
      commands.interaction.updateSelectionDraft({ currentX: 60, currentY: 80 })
      commands.interaction.settleSelectionDraft()
      commands.interaction.endSelectionDraft()

      expect(phases).toEqual(['active', 'active', 'settling', undefined])
    })

    it('keeps the pointer data of the session while it moves', () => {
      const { api, commands } = createCanvasStore()
      commands.interaction.startSelectionDraft(session)

      commands.interaction.updateSelectionDraft({ currentX: 60, currentY: 80 })

      expect(api.getState().interaction.selectionDraft).toEqual({
        ...session,
        currentX: 60,
        currentY: 80,
      })
    })

    it('replaces the session on each update, and stores a copy of the one it was given', () => {
      const { api, commands } = createCanvasStore()
      commands.interaction.startSelectionDraft(session)
      const first = api.getState().interaction.selectionDraft
      expect(first).not.toBe(session)

      commands.interaction.updateSelectionDraft({ currentX: 61, currentY: 80 })

      expect(api.getState().interaction.selectionDraft).not.toBe(first)
      expect(first?.currentX).toBe(10)
    })

    it('notifies nobody for an equal update, or an update with no session or a settling one', () => {
      const { api, commands } = createCanvasStore()
      const listener = vi.fn()
      api.subscribe(listener)

      commands.interaction.updateSelectionDraft({ currentX: 5, currentY: 5 })
      commands.interaction.settleSelectionDraft()
      commands.interaction.endSelectionDraft()
      expect(listener).not.toHaveBeenCalled()

      commands.interaction.startSelectionDraft(session)
      commands.interaction.updateSelectionDraft({ currentX: 10, currentY: 20 })
      expect(listener).toHaveBeenCalledTimes(1)

      commands.interaction.settleSelectionDraft()
      commands.interaction.updateSelectionDraft({ currentX: 99, currentY: 99 })
      commands.interaction.settleSelectionDraft()
      expect(listener).toHaveBeenCalledTimes(2)
      expect(api.getState().interaction.selectionDraft).toMatchObject({
        phase: 'settling',
        currentX: 10,
      })
    })

    it('settles with the last pointer it is given', () => {
      const { api, commands } = createCanvasStore()
      commands.interaction.startSelectionDraft(session)

      commands.interaction.settleSelectionDraft({ currentX: 70, currentY: 90 })

      expect(api.getState().interaction.selectionDraft).toMatchObject({
        phase: 'settling',
        currentX: 70,
        currentY: 90,
      })
    })

    it('ends a given session only while it is still the stored one', () => {
      const { api, commands } = createCanvasStore()
      commands.interaction.startSelectionDraft(session)
      commands.interaction.settleSelectionDraft()
      const settled = api.getState().interaction.selectionDraft!
      commands.interaction.startSelectionDraft({ ...session, pointerId: 2 })

      commands.interaction.endSelectionDraft(settled)
      expect(api.getState().interaction.selectionDraft).toMatchObject({ pointerId: 2 })

      commands.interaction.endSelectionDraft(api.getState().interaction.selectionDraft!)
      expect(api.getState().interaction.selectionDraft).toBeNull()
    })
  })

  describe('the node drag gesture', () => {
    const anchor = { nodeId: 'n1', offset: { x: 4, y: 6 } }
    const positions = new Map([['n1', { x: 0, y: 0 }]])
    const spaceRects = new Map([['s1', { x: 0, y: 0, width: 100, height: 100 }]])

    it('starts with nothing: no anchor, not dragging, no baseline', () => {
      const { api } = createCanvasStore()

      expect(api.getState().interaction.nodeDrag).toEqual({
        pointerAnchor: null,
        exclusiveAnchorNodeId: null,
        isDragging: false,
        baselinePositions: null,
        baselineSpaceRects: null,
      })
    })

    it('writes each field with its command, and notifies once per change', () => {
      const { api, commands } = createCanvasStore()
      const listener = vi.fn()
      api.subscribe(listener)

      commands.interaction.setNodeDragAnchor(anchor)
      commands.interaction.setExclusiveNodeDragAnchor('n1')
      commands.interaction.setNodeDragging(true)
      commands.interaction.setNodeDragBaseline({ positions, spaceRects })

      expect(listener).toHaveBeenCalledTimes(4)
      expect(api.getState().interaction.nodeDrag).toEqual({
        pointerAnchor: anchor,
        exclusiveAnchorNodeId: 'n1',
        isDragging: true,
        baselinePositions: positions,
        baselineSpaceRects: spaceRects,
      })
    })

    it('notifies nobody for an equal write: the batch path writes the dragging flag once per batch', () => {
      const { api, commands } = createCanvasStore()
      commands.interaction.setNodeDragAnchor(anchor)
      commands.interaction.setExclusiveNodeDragAnchor('n1')
      commands.interaction.setNodeDragging(true)
      commands.interaction.setNodeDragBaseline({ positions, spaceRects })
      const listener = vi.fn()
      api.subscribe(listener)

      commands.interaction.setNodeDragging(true)
      commands.interaction.setExclusiveNodeDragAnchor('n1')
      commands.interaction.setNodeDragAnchor({ nodeId: 'n1', offset: { x: 4, y: 6 } })
      commands.interaction.setNodeDragBaseline({ positions, spaceRects })

      expect(listener).not.toHaveBeenCalled()
    })

    it('stores a new offset for the same window, and notifies once per change', () => {
      const { api, commands } = createCanvasStore()
      commands.interaction.setNodeDragAnchor({ nodeId: 'n1', offset: { x: 4, y: 6 } })
      const listener = vi.fn()
      api.subscribe(listener)

      commands.interaction.setNodeDragAnchor({ nodeId: 'n1', offset: { x: 9, y: 6 } })
      commands.interaction.setNodeDragAnchor({ nodeId: 'n1', offset: { x: 9, y: 11 } })

      expect(listener).toHaveBeenCalledTimes(2)
      expect(api.getState().interaction.nodeDrag.pointerAnchor).toEqual({
        nodeId: 'n1',
        offset: { x: 9, y: 11 },
      })
    })

    it('endNodeDragGesture clears every field in one notification, and a second call notifies nobody', () => {
      const { api, commands } = createCanvasStore()
      commands.interaction.setNodeDragAnchor(anchor)
      commands.interaction.setExclusiveNodeDragAnchor('n1')
      commands.interaction.setNodeDragging(true)
      commands.interaction.setNodeDragBaseline({ positions, spaceRects })
      const listener = vi.fn()
      api.subscribe(listener)

      commands.interaction.endNodeDragGesture()
      commands.interaction.endNodeDragGesture()

      expect(listener).toHaveBeenCalledTimes(1)
      expect(api.getState().interaction.nodeDrag).toEqual({
        pointerAnchor: null,
        exclusiveAnchorNodeId: null,
        isDragging: false,
        baselinePositions: null,
        baselineSpaceRects: null,
      })
    })

    it('does not touch the live overlay or the marquee', () => {
      const { api, commands } = createCanvasStore()
      commands.interaction.setNodeDragging(true)
      const { liveNodes, selectionDraft } = api.getState().interaction

      commands.interaction.endNodeDragGesture()

      expect(api.getState().interaction.liveNodes).toBe(liveNodes)
      expect(api.getState().interaction.selectionDraft).toBe(selectionDraft)
    })

    it('gives a new store an empty gesture', () => {
      const first = createCanvasStore()
      first.commands.interaction.setNodeDragging(true)

      expect(createCanvasStore().api.getState().interaction.nodeDrag.isDragging).toBe(false)
    })
  })
})
