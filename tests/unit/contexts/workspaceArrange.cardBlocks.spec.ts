import { describe, expect, it } from 'vitest'
import { getCollapsedNodeSize } from '../../../src/contexts/workspace/domain/collapsedNodeGeometry'
import { arrangeWorkspaceAll } from '../../../src/contexts/workspace/domain/workspaceArrange/workspaceArrange.all'
import { arrangeWorkspaceCanvas } from '../../../src/contexts/workspace/domain/workspaceArrange/workspaceArrange.canvas'
import {
  CARD_BLOCK_GAP_PX,
  rankCardInBlock,
  resolveCardBlockShape,
} from '../../../src/contexts/workspace/domain/workspaceArrange/workspaceArrange.cardBlocks'
import { arrangeWorkspaceInSpace } from '../../../src/contexts/workspace/domain/workspaceArrange/workspaceArrange.inSpace'
import type {
  WorkspaceArrangeNode,
  WorkspaceArrangeNodeData,
  WorkspaceArrangeSpace,
} from '../../../src/contexts/workspace/domain/workspaceArrange/workspaceArrange.shared'
import { resolveArrangeWrapWidth } from '../../../src/contexts/workspace/domain/workspaceArrange/workspaceArrange.viewport'
import { resolveCanonicalNodeSize } from '../../../src/contexts/workspace/domain/workspaceNodeSizing'
import { SPACE_NODE_PADDING } from '../../../src/contexts/workspace/domain/workspaceSpaceLayout'

const CARD = getCollapsedNodeSize()
const STRIDE = { x: CARD.width + CARD_BLOCK_GAP_PX, y: CARD.height + CARD_BLOCK_GAP_PX }

function windowNode(
  id: string,
  kind: WorkspaceArrangeNodeData['kind'],
  position: { x: number; y: number },
  extra: Partial<WorkspaceArrangeNodeData> = {},
): WorkspaceArrangeNode {
  return {
    id,
    position,
    data: { kind, ...resolveCanonicalNodeSize({ kind, bucket: 'regular' }), ...extra },
  }
}

function space(id: string, nodeIds: string[], rect: WorkspaceArrangeSpace['rect']) {
  return { id, nodeIds, rect }
}

function rectOf(node: WorkspaceArrangeNode, cards: ReadonlySet<string>) {
  const size = cards.has(node.id) ? CARD : node.data
  return { x: node.position.x, y: node.position.y, width: size.width, height: size.height }
}

function overlaps(
  left: { x: number; y: number; width: number; height: number },
  right: { x: number; y: number; width: number; height: number },
): boolean {
  return (
    left.x < right.x + right.width &&
    right.x < left.x + left.width &&
    left.y < right.y + right.height &&
    right.y < left.y + left.height
  )
}

describe('arrange with collapsed cards', () => {
  it('shapes a block as columns beside windows and as rows of 3 or 4 alone', () => {
    expect(resolveCardBlockShape(2, 0)).toEqual({ columns: 2, rows: 1 })
    expect(resolveCardBlockShape(3, 0)).toEqual({ columns: 3, rows: 1 })
    expect(resolveCardBlockShape(5, 0)).toEqual({ columns: 3, rows: 2 })
    expect(resolveCardBlockShape(6, 0)).toEqual({ columns: 3, rows: 2 })
    expect(resolveCardBlockShape(7, 0)).toEqual({ columns: 4, rows: 2 })
    // Beside a window 404 high, a column holds 4 cards (4 × 80 + 3 × 12 = 356).
    expect(resolveCardBlockShape(7, 404)).toEqual({ columns: 2, rows: 4 })
    expect(resolveCardBlockShape(2, 404)).toEqual({ columns: 1, rows: 2 })
    // A window lower than a card still leaves one row.
    expect(resolveCardBlockShape(3, 40)).toEqual({ columns: 3, rows: 1 })
    // Beside a low window the block grows down, never wider than alone.
    expect(resolveCardBlockShape(5, 156)).toEqual({ columns: 3, rows: 2 })
    expect(resolveCardBlockShape(9, 172)).toEqual({ columns: 4, rows: 3 })
  })

  it('lays a Space of only cards out as one block, needing-a-look first, and fits the Space to it', () => {
    const nodes = [
      windowNode('done', 'task', { x: 40, y: 40 }, { task: { status: 'done' } }),
      windowNode('note', 'note', { x: 900, y: 40 }),
      // A waiting Agent keeps its launch status (`running`) and carries `waiting` on its live
      // observation (#966).
      windowNode(
        'waiting',
        'agent',
        { x: 40, y: 700 },
        { status: 'running', agentRuntimeObservation: { status: 'waiting' } },
      ),
      windowNode('running', 'terminal', { x: 900, y: 700 }, { status: 'running' }),
    ]
    const cards = new Set(nodes.map(node => node.id))
    const spaces = [
      space('s', cards.size ? [...cards] : [], { x: 0, y: 0, width: 1600, height: 1200 }),
    ]
    const result = arrangeWorkspaceInSpace({ spaceId: 's', nodes, spaces, cardNodeIds: cards })

    const at = new Map(result.nodes.map(node => [node.id, node.position]))
    const origin = at.get('waiting')!
    // 4 cards: 3 a row. Waiting Agent, running terminal, idle note, then the done task.
    expect(at.get('running')).toEqual({ x: origin.x + STRIDE.x, y: origin.y })
    expect(at.get('note')).toEqual({ x: origin.x + 2 * STRIDE.x, y: origin.y })
    expect(at.get('done')).toEqual({ x: origin.x, y: origin.y + STRIDE.y })
    // The Space is as large as its cards, not a terminal's room.
    expect(result.spaces[0]!.rect).toEqual({
      x: origin.x - SPACE_NODE_PADDING,
      y: origin.y - SPACE_NODE_PADDING,
      width: 3 * CARD.width + 2 * CARD_BLOCK_GAP_PX + 2 * SPACE_NODE_PADDING,
      height: 2 * CARD.height + CARD_BLOCK_GAP_PX + 2 * SPACE_NODE_PADDING,
    })
    // A card keeps its window: its data is the caller's own, only its position moved.
    for (const node of result.nodes) {
      expect(node.data).toBe(nodes.find(input => input.id === node.id)!.data)
    }
    expect(result.spaces[0]!.nodeIds).toBe(spaces[0]!.nodeIds)

    // Arranging again changes nothing.
    const again = arrangeWorkspaceInSpace({
      spaceId: 's',
      nodes: result.nodes,
      spaces: result.spaces,
      cardNodeIds: cards,
    })
    expect(again.didChange).toBe(false)
    expect(again.nodes).toBe(result.nodes)
  })

  it('ranks waiting Agents and terminals hosting a waiting typed agent ahead of running cards (#966)', () => {
    const waitingAgent = windowNode(
      'waiting-agent',
      'agent',
      { x: 40, y: 700 },
      { status: 'running', agentRuntimeObservation: { status: 'waiting' } },
    )
    const waitingTerminalAgent = windowNode(
      'waiting-terminal-agent',
      'terminal',
      { x: 40, y: 900 },
      {
        status: 'running',
        agentOverlay: { activity: { phase: 'waiting' }, status: 'waiting' },
        agentRuntimeObservation: { status: 'waiting' },
      },
    )
    const exitedAgentWithStaleObservation = windowNode(
      'exited-agent',
      'agent',
      { x: 40, y: 200 },
      { status: 'exited', agentRuntimeObservation: { status: 'waiting' } },
    )
    const runningAgent = windowNode(
      'running-agent',
      'agent',
      { x: 40, y: 100 },
      { status: 'running', agentRuntimeObservation: { status: 'running' } },
    )

    expect(rankCardInBlock(waitingAgent.data)).toBe(0)
    expect(rankCardInBlock(waitingTerminalAgent.data)).toBe(0)
    expect(rankCardInBlock(runningAgent.data)).toBe(1)
    // Terminal PTY state (`exited`) outranks stale runtime observation, matching resolveAgentPresentation.
    expect(rankCardInBlock(exitedAgentWithStaleObservation.data)).toBe(2)

    const nodes = [
      runningAgent,
      exitedAgentWithStaleObservation,
      waitingAgent,
      waitingTerminalAgent,
    ]
    const cards = new Set(nodes.map(node => node.id))
    const spaces = [space('s', [...cards], { x: 0, y: 0, width: 1600, height: 1200 })]
    const result = arrangeWorkspaceInSpace({ spaceId: 's', nodes, spaces, cardNodeIds: cards })
    const at = new Map(result.nodes.map(node => [node.id, node.position]))
    const origin = at.get('waiting-agent')!
    expect(at.get('waiting-terminal-agent')).toEqual({ x: origin.x + STRIDE.x, y: origin.y })
    expect(at.get('running-agent')).toEqual({ x: origin.x + 2 * STRIDE.x, y: origin.y })
    expect(at.get('exited-agent')).toEqual({ x: origin.x, y: origin.y + STRIDE.y })
  })

  it('stands cards in a column beside the window they share a Space with', () => {
    const nodes = [
      windowNode('terminal', 'terminal', { x: 24, y: 24 }),
      ...Array.from({ length: 5 }, (_, index) =>
        windowNode(`card-${index}`, 'note', { x: 24 + index * 40, y: 700 + index * 30 }),
      ),
    ]
    const cards = new Set(nodes.slice(1).map(node => node.id))
    const spaces = [
      space(
        's',
        nodes.map(node => node.id),
        { x: 0, y: 0, width: 2000, height: 1400 },
      ),
    ]
    const result = arrangeWorkspaceInSpace({ spaceId: 's', nodes, spaces, cardNodeIds: cards })

    const terminal = result.nodes.find(node => node.id === 'terminal')!
    const placed = result.nodes.filter(node => cards.has(node.id)).map(node => rectOf(node, cards))
    const top = Math.min(...placed.map(rect => rect.y))
    const bottom = Math.max(...placed.map(rect => rect.y + rect.height))
    // No taller than the window, and nothing overlaps.
    expect(bottom - top).toBeLessThanOrEqual(terminal.data.height)
    const rects = result.nodes.map(node => rectOf(node, cards))
    rects.forEach((rect, index) =>
      rects.slice(index + 1).forEach(other => expect(overlaps(rect, other)).toBe(false)),
    )
    // The window keeps its canonical size; no card was resized.
    expect(terminal.data).toBe(nodes[0]!.data)
  })

  it('arranges the cards of other containers at their card size and leaves them as laid out', () => {
    const nodes = [
      windowNode('a', 'note', { x: 24, y: 24 }),
      windowNode('b', 'note', { x: 24 + STRIDE.x, y: 24 }),
      windowNode('root', 'terminal', { x: 3000, y: 3000 }),
    ]
    const cards = new Set(['a', 'b'])
    const spaces = [space('s', ['a', 'b'], { x: 0, y: 0, width: 2 * STRIDE.x + 36, height: 128 })]
    const result = arrangeWorkspaceCanvas({
      nodes,
      spaces,
      wrapWidth: 4000,
      cardNodeIds: cards,
    })
    const rect = result.spaces[0]!.rect!
    const a = result.nodes.find(node => node.id === 'a')!.position
    const b = result.nodes.find(node => node.id === 'b')!.position
    // The Space is fitted to its cards, not to their windows, and the cards keep their places in it.
    expect(rect.width).toBe(2 * CARD.width + CARD_BLOCK_GAP_PX + 2 * SPACE_NODE_PADDING)
    expect(rect.height).toBe(CARD.height + 2 * SPACE_NODE_PADDING)
    expect(b).toEqual({ x: a.x + STRIDE.x, y: a.y })
  })

  it('puts empty Spaces after the ones with content', () => {
    const nodes = [windowNode('n', 'note', { x: 900, y: 900 })]
    const spaces = [
      space('empty', [], { x: 0, y: 0, width: 276, height: 180 }),
      space('full', ['n'], { x: 880, y: 880, width: 300, height: 300 }),
    ]
    const result = arrangeWorkspaceCanvas({
      nodes,
      spaces,
      wrapWidth: 4000,
      cardNodeIds: new Set(['n']),
    })
    const empty = result.spaces.find(item => item.id === 'empty')!.rect!
    const full = result.spaces.find(item => item.id === 'full')!.rect!
    expect(empty.x > full.x || empty.y > full.y).toBe(true)
  })

  it('takes at most 70% of the area the same canvas takes with every window open', () => {
    // The canvas this work started from: eleven Spaces (four empty) and nine root windows, five of
    // the twenty-nine windows open and the rest collapsed.
    const layout = [
      ['task', 'task:doing', 'task'],
      ['note', 'note', 'task:ai_done'],
      ['note', 'note', 'task:done'],
      ['note!', 'note', 'note', 'note', 'task:done', 'task'],
      ['task', 'task:doing!', 'task:done'],
      ['note', 'note'],
      ['note', 'note', 'note', 'note', 'task:ai_done', 'task', 'note'],
      [],
      [],
      [],
      [],
    ]
    const roots = [
      'note',
      'note',
      'note',
      'task',
      'agent:running!',
      'agent:waiting!',
      'agent:running!',
      'terminal',
      'terminal:failed',
    ]
    let seed = 11
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const nodes: WorkspaceArrangeNode[] = []
    const open = new Set<string>()
    const make = (spec: string, x: number, y: number): string => {
      const [kindSpec, state = ''] = spec.replace('!', '').split(':')
      const kind = kindSpec as WorkspaceArrangeNodeData['kind']
      const id = `n${nodes.length}`
      const extra: Partial<WorkspaceArrangeNodeData> =
        kind === 'task'
          ? { task: { status: state || 'todo' } }
          : state === 'failed'
            ? { status: 'exited', exitCode: 1 }
            : state
              ? { status: state }
              : {}
      nodes.push(windowNode(id, kind, { x, y }, extra))
      if (spec.endsWith('!')) {
        open.add(id)
      }
      return id
    }
    const spaces = layout.map((members, index) => {
      const x = Math.round(random() * 6000)
      const y = Math.round(random() * 4000)
      const ids = members.map((spec, at) =>
        make(spec, x + 24 + (at % 3) * 300, y + 24 + Math.floor(at / 3) * 400),
      )
      return space(
        `space-${index}`,
        ids,
        ids.length ? { x, y, width: 1000, height: 900 } : { x, y, width: 276, height: 180 },
      )
    })
    for (const spec of roots) {
      make(spec, Math.round(random() * 6000), Math.round(random() * 4000))
    }
    const viewport = { width: 1755, height: 1027 }
    const arrange = (cardNodeIds?: ReadonlySet<string>) =>
      arrangeWorkspaceAll({
        nodes,
        spaces,
        wrapWidth: resolveArrangeWrapWidth(viewport),
        viewport,
        cardNodeIds,
      })
    const cards = new Set(nodes.filter(node => !open.has(node.id)).map(node => node.id))
    const area = (result: ReturnType<typeof arrange>, collapsed: ReadonlySet<string>) => {
      const rects = [
        ...result.spaces.map(item => item.rect!),
        ...result.nodes.map(node => rectOf(node, collapsed)),
      ]
      const width =
        Math.max(...rects.map(rect => rect.x + rect.width)) - Math.min(...rects.map(rect => rect.x))
      const height =
        Math.max(...rects.map(rect => rect.y + rect.height)) -
        Math.min(...rects.map(rect => rect.y))
      return width * height
    }

    const withCards = arrange(cards)
    // Measured 0.68 against the default arrange of the same windows open. The canvas composition
    // is scored by how large it reads in the viewport, not by its area, so this is a ceiling.
    expect(area(withCards, cards) / area(arrange(), new Set())).toBeLessThanOrEqual(0.7)
    // Nothing overlaps: no two windows or cards, and no Space over another.
    const rects = withCards.nodes.map(node => rectOf(node, cards))
    rects.forEach((rect, index) =>
      rects.slice(index + 1).forEach(other => expect(overlaps(rect, other)).toBe(false)),
    )
    const frames = withCards.spaces.map(item => item.rect!)
    frames.forEach((rect, index) =>
      frames.slice(index + 1).forEach(other => expect(overlaps(rect, other)).toBe(false)),
    )
  })
})
