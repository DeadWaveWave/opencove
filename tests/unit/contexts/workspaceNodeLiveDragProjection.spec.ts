import { describe, expect, it } from 'vitest'
import type { WorkspaceSpaceRect } from '../../../src/contexts/workspace/presentation/renderer/types'
import {
  projectWorkspaceNodeLiveDragLayout,
  projectWorkspaceNodePrimaryDragLayout,
} from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useSpaceOwnership.projectLayout'
import { projectWorkspaceNodeLiveDropLayout } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useSpaceOwnership.projectDropLayout'
import { buildDragBaselineNodes } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useApplyNodeChanges.helpers'
import { projectWorkspaceSpaceDragLayout } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useSpaceDrag.finalize'
import { resolveResizedSpaceRect } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useSpaceDrag.preview'
import type { SpaceDragState } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/types'
import { shouldResolveLiveDragSecondaryProjection } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useNodeDragSession.liveProjection'
import {
  createNode,
  createSpace,
  expectInsideSpaceWithPadding,
  expectProjectedPosition,
  intersects,
  rectForPosition,
} from './workspaceNodeProjection.testUtils'

describe('workspace node live drag projection', () => {
  it('throttles only secondary layout work for slow movement', () => {
    const lastProjection = {
      anchorPoint: { x: 100, y: 100 },
      draggedNodeKey: 'drag',
      projectedAtMs: 1_000,
      targetSpaceId: 'space-a',
    }

    expect(
      shouldResolveLiveDragSecondaryProjection({
        lastProjection,
        draggedNodeKey: 'drag',
        anchorPoint: { x: 103, y: 100 },
        nowMs: 1_024,
        targetSpaceId: 'space-a',
      }),
    ).toBe(false)
    expect(
      shouldResolveLiveDragSecondaryProjection({
        lastProjection,
        draggedNodeKey: 'drag',
        anchorPoint: { x: 124, y: 100 },
        nowMs: 1_024,
        targetSpaceId: 'space-a',
      }),
    ).toBe(true)
    expect(
      shouldResolveLiveDragSecondaryProjection({
        lastProjection,
        draggedNodeKey: 'drag',
        anchorPoint: { x: 103, y: 100 },
        nowMs: 1_120,
        targetSpaceId: 'space-a',
      }),
    ).toBe(true)
    expect(
      shouldResolveLiveDragSecondaryProjection({
        lastProjection,
        draggedNodeKey: 'drag',
        anchorPoint: { x: 102, y: 100 },
        nowMs: 1_024,
        targetSpaceId: 'space-b',
      }),
    ).toBe(true)
  })

  it('keeps slow root drags fully outside a Space without horizontal snap-back', () => {
    const spaceRect: WorkspaceSpaceRect = { x: 100, y: 100, width: 400, height: 300 }
    const space = createSpace({ id: 'space', rect: spaceRect, nodeIds: [] })
    const dragNode = createNode({ id: 'drag', position: { x: 560, y: 200 } })
    const nodes = [dragNode]
    let previousPrimaryX = Number.NEGATIVE_INFINITY
    let previousLiveX = Number.NEGATIVE_INFINITY

    for (let step = 0; step <= 4; step += 1) {
      const desiredPosition = { x: 456 + step, y: 200 }
      const input = {
        nodes,
        spaces: [space],
        draggedNodeIds: ['drag'],
        draggedNodePositionById: new Map([['drag', desiredPosition]]),
        dragDx: desiredPosition.x - dragNode.position.x,
        dragDy: 0,
        dropFlowPoint: { x: 501 + step, y: 220 },
      }

      const primary = projectWorkspaceNodePrimaryDragLayout(input)
      const live = projectWorkspaceNodeLiveDragLayout(input)
      const primaryPosition = expectProjectedPosition(primary, 'drag')
      const livePosition = expectProjectedPosition(live, 'drag')

      expect(primary?.targetSpaceId, `primary step ${step}: root target`).toBeNull()
      expect(live?.targetSpaceId, `live step ${step}: root target`).toBeNull()
      expect(
        intersects(rectForPosition(dragNode, primaryPosition), spaceRect),
        `primary step ${step}: active rect must not straddle Space`,
      ).toBe(false)
      expect(
        intersects(rectForPosition(dragNode, livePosition), spaceRect),
        `live step ${step}: active rect must not straddle Space`,
      ).toBe(false)
      expect(
        primaryPosition.x,
        `primary step ${step}: no horizontal backtrack`,
      ).toBeGreaterThanOrEqual(previousPrimaryX)
      expect(livePosition.x, `live step ${step}: no horizontal backtrack`).toBeGreaterThanOrEqual(
        previousLiveX,
      )

      previousPrimaryX = primaryPosition.x
      previousLiveX = livePosition.x
    }
  })

  it('keeps the active window fully inside the target Space padding on every slow edge frame', () => {
    const spaceRect: WorkspaceSpaceRect = { x: 100, y: 100, width: 400, height: 300 }
    const space = createSpace({ id: 'space', rect: spaceRect, nodeIds: ['drag'] })
    const dragNode = createNode({ id: 'drag', position: { x: 220, y: 180 } })
    const nodes = [dragNode]

    for (let step = 0; step <= 4; step += 1) {
      const desiredPosition = { x: 376 + step, y: 180 }
      const input = {
        nodes,
        spaces: [space],
        draggedNodeIds: ['drag'],
        draggedNodePositionById: new Map([['drag', desiredPosition]]),
        dragDx: desiredPosition.x - dragNode.position.x,
        dragDy: 0,
        dropFlowPoint: { x: 495 + step, y: 220 },
      }

      const primary = projectWorkspaceNodePrimaryDragLayout(input)
      const live = projectWorkspaceNodeLiveDragLayout(input)
      const primaryPosition = expectProjectedPosition(primary, 'drag')
      const livePosition = expectProjectedPosition(live, 'drag')

      expect(primary?.targetSpaceId, `primary step ${step}: target`).toBe('space')
      expect(live?.targetSpaceId, `live step ${step}: target`).toBe('space')
      expectInsideSpaceWithPadding(
        rectForPosition(dragNode, primaryPosition),
        spaceRect,
        `primary step ${step}`,
      )
      expectInsideSpaceWithPadding(
        rectForPosition(dragNode, livePosition),
        spaceRect,
        `live step ${step}`,
      )
      expect(livePosition, `live step ${step}: secondary must preserve active`).toEqual(
        primaryPosition,
      )
    }
  })

  it('never lets live peer push-away overwrite the active primary position', () => {
    const spaceRect: WorkspaceSpaceRect = { x: 0, y: 0, width: 700, height: 420 }
    const space = createSpace({ id: 'space', rect: spaceRect, nodeIds: ['drag', 'peer'] })
    const dragNode = createNode({
      id: 'drag',
      position: { x: 80, y: 120 },
      width: 180,
      height: 120,
    })
    const peerNode = createNode({
      id: 'peer',
      position: { x: 360, y: 120 },
      width: 180,
      height: 120,
    })
    const desiredPosition = { x: 260, y: 120 }
    const input = {
      nodes: [dragNode, peerNode],
      spaces: [space],
      draggedNodeIds: ['drag'],
      draggedNodePositionById: new Map([['drag', desiredPosition]]),
      dragDx: desiredPosition.x - dragNode.position.x,
      dragDy: 0,
      dropFlowPoint: { x: 300, y: 180 },
    }

    const primary = projectWorkspaceNodePrimaryDragLayout(input)
    const live = projectWorkspaceNodeLiveDragLayout(input)
    const liveDrop = projectWorkspaceNodeLiveDropLayout(input)
    const primaryPosition = expectProjectedPosition(primary, 'drag')
    const liveActivePosition = expectProjectedPosition(live, 'drag')
    const livePeerPosition = expectProjectedPosition(live, 'peer')
    const liveDropActivePosition = expectProjectedPosition(liveDrop, 'drag')

    expect(liveActivePosition).toEqual(primaryPosition)
    expect(liveDropActivePosition).toEqual(primaryPosition)
    expect(liveDrop.nextSpaces).toBe(input.spaces)
    expect(liveDrop.hasSpaceChange).toBe(false)
    expect(
      intersects(
        rectForPosition(dragNode, liveActivePosition),
        rectForPosition(peerNode, livePeerPosition),
      ),
      'live peer projection should move the peer around the protected active window',
    ).toBe(false)
  })

  it('restores peer layout from the previous target on the next secondary projection', () => {
    const space = createSpace({
      id: 'space-a',
      rect: { x: 0, y: 0, width: 700, height: 400 },
      nodeIds: ['drag', 'peer-a'],
    })
    const dragNode = createNode({
      id: 'drag',
      position: { x: 80, y: 120 },
      width: 180,
      height: 120,
    })
    const peerNode = createNode({
      id: 'peer-a',
      position: { x: 360, y: 120 },
      width: 180,
      height: 120,
    })
    const baselineNodes = [dragNode, peerNode]
    const insideProjection = projectWorkspaceNodeLiveDropLayout({
      nodes: baselineNodes,
      spaces: [space],
      draggedNodeIds: ['drag'],
      draggedNodePositionById: new Map([['drag', { x: 260, y: 120 }]]),
      dragDx: 180,
      dragDy: 0,
      dropFlowPoint: { x: 300, y: 180 },
    })
    const pushedPeerPosition = expectProjectedPosition(insideProjection, 'peer-a')
    expect(pushedPeerPosition).not.toEqual(peerNode.position)

    const liveNodes = baselineNodes.map(node => ({
      ...node,
      position: insideProjection.nextNodePositionById.get(node.id) ?? node.position,
    }))
    const rootProjection = projectWorkspaceNodeLiveDropLayout({
      nodes: baselineNodes,
      spaces: [space],
      draggedNodeIds: ['drag'],
      draggedNodePositionById: new Map([['drag', { x: 760, y: 120 }]]),
      dragDx: 680,
      dragDy: 0,
      dropFlowPoint: { x: 800, y: 180 },
    })
    const restoredNodes = liveNodes.map(node => ({
      ...node,
      position: rootProjection.nextNodePositionById.get(node.id) ?? node.position,
    }))

    expect(rootProjection.targetSpaceId).toBeNull()
    expect(restoredNodes.find(node => node.id === 'peer-a')?.position).toEqual(peerNode.position)
  })

  it('switches parent to child target immediately from the latest pointer position', () => {
    const parentRect: WorkspaceSpaceRect = { x: 0, y: 0, width: 800, height: 500 }
    const childRect: WorkspaceSpaceRect = { x: 320, y: 120, width: 260, height: 220 }
    const parent = createSpace({ id: 'parent', rect: parentRect, nodeIds: ['drag'] })
    const child = createSpace({
      id: 'child',
      rect: childRect,
      nodeIds: [],
      parentSpaceId: 'parent',
    })
    const dragNode = createNode({ id: 'drag', position: { x: 120, y: 170 }, width: 100 })
    const desiredPosition = { x: 280, y: 170 }
    const baseInput = {
      nodes: [dragNode],
      spaces: [parent, child],
      draggedNodeIds: ['drag'],
      draggedNodePositionById: new Map([['drag', desiredPosition]]),
      dragDx: desiredPosition.x - dragNode.position.x,
      dragDy: 0,
    }

    const primaryBefore = projectWorkspaceNodePrimaryDragLayout({
      ...baseInput,
      dropFlowPoint: { x: 319, y: 210 },
    })
    const liveBefore = projectWorkspaceNodeLiveDragLayout({
      ...baseInput,
      dropFlowPoint: { x: 319, y: 210 },
    })
    const primaryAfter = projectWorkspaceNodePrimaryDragLayout({
      ...baseInput,
      dropFlowPoint: { x: 321, y: 210 },
    })
    const liveAfter = projectWorkspaceNodeLiveDragLayout({
      ...baseInput,
      dropFlowPoint: { x: 321, y: 210 },
    })

    expect(primaryBefore?.targetSpaceId).toBe('parent')
    expect(liveBefore?.targetSpaceId).toBe('parent')
    expect(
      intersects(
        rectForPosition(dragNode, expectProjectedPosition(primaryBefore, 'drag')),
        childRect,
      ),
      'parent primary must keep the active window out of the child before pointer entry',
    ).toBe(false)
    expect(
      intersects(rectForPosition(dragNode, expectProjectedPosition(liveBefore, 'drag')), childRect),
      'parent live projection must keep the active window out of the child before pointer entry',
    ).toBe(false)

    expect(primaryAfter?.targetSpaceId).toBe('child')
    expect(liveAfter?.targetSpaceId).toBe('child')
    expectInsideSpaceWithPadding(
      rectForPosition(dragNode, expectProjectedPosition(primaryAfter, 'drag')),
      childRect,
      'child primary after a 2px pointer transition',
    )
    expectInsideSpaceWithPadding(
      rectForPosition(dragNode, expectProjectedPosition(liveAfter, 'drag')),
      childRect,
      'child live after a 2px pointer transition',
    )
  })
})

// #760: the push-away of a drag starts from where a window is now. Every window the drag does not
// hold is re-baselined to its committed position each frame; a window the drag holds (the overlay's
// ids, and the dragged ones) keeps the drag-start baseline, so a window it pushed is pushed again
// from where the drag put it. Rows 2 and 3 of each table are the guards against over-reaching.
const byId = (nodes: ReturnType<typeof createNode>[]) =>
  new Map(nodes.map(node => [node.id, node] as const))

describe('drag baseline of a window the drag does not hold (#760)', () => {
  const OLD = { x: 800, y: 0 }
  const MOVED = { x: 800, y: 500 }
  const PUSHED = { x: 1000, y: 0 }

  it('re-baselines a window that something else moved during the drag to where it is now', () => {
    const live = [createNode({ id: 'w', position: OLD })]
    const committed = [createNode({ id: 'w', position: MOVED })]

    const result = buildDragBaselineNodes({
      nodes: live,
      baselinePositionById: new Map([['w', OLD]]),
      shiftNodeIds: null,
      committedById: byId(committed),
      heldNodeIds: new Set(['drag']),
    })

    expect(result[0].position).toEqual(MOVED)
  })

  it('keeps the drag-start baseline of a window the drag already pushed, also after a move from elsewhere', () => {
    const live = [createNode({ id: 'w', position: PUSHED })]
    const committed = [createNode({ id: 'w', position: MOVED })]

    const result = buildDragBaselineNodes({
      nodes: live,
      baselinePositionById: new Map([['w', OLD]]),
      shiftNodeIds: null,
      committedById: byId(committed),
      heldNodeIds: new Set(['w']),
    })

    expect(result[0].position).toEqual(OLD)
  })

  it('keeps the dragged window at its baseline, and an untouched window as it is', () => {
    const drag = createNode({ id: 'drag', position: { x: 0, y: 0 } })
    const still = createNode({ id: 'still', position: OLD })
    const committed = [{ ...drag }, { ...still }]

    const result = buildDragBaselineNodes({
      nodes: [createNode({ id: 'drag', position: { x: 300, y: 40 } }), still],
      baselinePositionById: new Map([
        ['drag', { x: 0, y: 0 }],
        ['still', OLD],
      ]),
      shiftNodeIds: null,
      committedById: byId(committed),
      heldNodeIds: new Set(['drag']),
    })

    expect(result[0].position).toEqual({ x: 0, y: 0 })
    expect(result[1]).toBe(still)
  })

  it('falls back to the baseline for a window the document no longer holds, and ignores a window with no baseline', () => {
    const gone = createNode({ id: 'gone', position: PUSHED })
    const fresh = createNode({ id: 'fresh', position: MOVED })

    const result = buildDragBaselineNodes({
      nodes: [gone, fresh],
      baselinePositionById: new Map([['gone', OLD]]),
      shiftNodeIds: null,
      committedById: byId([fresh]),
      heldNodeIds: new Set(),
    })

    expect(result[0].position).toEqual(OLD)
    expect(result[1]).toBe(fresh)
  })

  it('is the baseline of today without a committed view', () => {
    const live = [createNode({ id: 'w', position: PUSHED })]

    const result = buildDragBaselineNodes({
      nodes: live,
      baselinePositionById: new Map([['w', OLD]]),
      shiftNodeIds: null,
    })

    expect(result[0].position).toEqual(OLD)
  })
})

describe('Space drag baseline of a window the drag does not hold (#760)', () => {
  const SPACE_RECT: WorkspaceSpaceRect = { x: 0, y: 0, width: 600, height: 400 }
  const OLD = { x: 650, y: 100 }

  function dragStateFor(): SpaceDragState {
    return {
      pointerId: 1,
      spaceId: 'space',
      startFlow: { x: 0, y: 0 },
      startClient: { x: 0, y: 0 },
      togglesSelection: false,
      initialRect: SPACE_RECT,
      allNodePositions: new Map([['w', OLD]]),
      initialNodePositions: new Map(),
      ownedBounds: null,
      handle: { kind: 'move' },
    }
  }

  function positionOfW(nodePosition: { x: number; y: number }, heldNodeIds: ReadonlySet<string>) {
    const projected = projectWorkspaceSpaceDragLayout({
      dragState: dragStateFor(),
      dx: 100,
      dy: 0,
      nodes: [createNode({ id: 'w', position: nodePosition })],
      spaces: [createSpace({ id: 'space', rect: SPACE_RECT, nodeIds: [] })],
      resolveResizedRect: resolveResizedSpaceRect,
      heldNodeIds,
    })
    return projected.nextNodePositionById.get('w')
  }

  it('leaves a window that something else moved out of the way where it is now', () => {
    expect(positionOfW({ x: 650, y: 900 }, new Set())).toEqual({ x: 650, y: 900 })
  })

  it('pushes a window the drag already holds from the drag-start place, wherever it is now', () => {
    const pushed = positionOfW(OLD, new Set(['w']))

    expect(pushed?.x).toBeGreaterThan(OLD.x)
    expect(positionOfW({ x: 650, y: 900 }, new Set(['w']))).toEqual(pushed)
  })

  it('pushes an untouched window as today', () => {
    expect(positionOfW(OLD, new Set())?.x).toBeGreaterThan(OLD.x)
  })
})
