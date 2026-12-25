import { describe, expect, it } from 'vitest'
import type { Node } from '@xyflow/react'
import type { TerminalNodeData, WorkspaceNodeKind, WorkspaceSpaceState } from '../../../types'
import type { SpaceVisual } from '../types'
import { buildSpaceCards } from './spaceCards'

const words = { newSession: 'New session', defaultModel: 'default model' }

function space(
  id: string,
  nodeIds: string[],
  parentSpaceId: string | null = null,
): SpaceVisual & WorkspaceSpaceState {
  return {
    id,
    name: id,
    directoryPath: '/repo',
    targetMountId: null,
    parentSpaceId,
    boundary: null,
    sortOrder: 0,
    labelColor: null,
    nodeIds,
    rect: { x: 100, y: 100, width: 1000, height: 500 },
    hasExplicitRect: true,
  }
}

function node(
  id: string,
  kind: WorkspaceNodeKind,
  data: Partial<TerminalNodeData> = {},
  extra: Partial<Node<TerminalNodeData>> = {},
): Node<TerminalNodeData> {
  return {
    id,
    position: { x: 100, y: 100 },
    data: {
      kind,
      title: id,
      titlePinnedByUser: true,
      status: null,
      width: 500,
      height: 250,
      agent: null,
      ...data,
    },
    ...extra,
  } as Node<TerminalNodeData>
}

const agent = (id: string, status: TerminalNodeData['status'], y: number) =>
  node(
    id,
    'agent',
    { status, agent: { provider: 'codex' } as TerminalNodeData['agent'] },
    { position: { x: 100, y } },
  )

describe('Space cards', () => {
  it('lists agents in reading order, except that failures and work come before the rest', () => {
    const nodes = [
      agent('quiet', 'standby', 100),
      agent('second', 'running', 400),
      agent('first', 'running', 300),
      agent('broken', 'failed', 500),
    ]
    const spaces = [space('s', ['quiet', 'second', 'first', 'broken'])]
    const [card] = buildSpaceCards(spaces, spaces, nodes, null, words)
    expect(card?.agents.map(row => row.id)).toEqual(['broken', 'first', 'second', 'quiet'])
  })

  it('counts the other windows by kind and leaves out what is hidden', () => {
    const nodes = [
      node('n', 'note'),
      node('t1', 'terminal'),
      node('t2', 'terminal'),
      node('gone', 'task', {}, { hidden: true }),
      node('loose', 'task'),
    ]
    const spaces = [space('s', ['n', 't1', 't2', 'gone'])]
    const [card] = buildSpaceCards(spaces, spaces, nodes, null, words)
    expect(card?.counts).toEqual([
      { kind: 'terminal', count: 2 },
      { kind: 'note', count: 1 },
    ])
    expect(card?.windows.map(window => window.id)).toEqual(['n', 't1', 't2'])
  })

  it('says that someone waits only while an agent does', () => {
    const waitingIn = (status: TerminalNodeData['status']) => {
      const spaces = [space('s', ['a'])]
      return buildSpaceCards(spaces, spaces, [agent('a', status, 100)], null, words)[0]?.waiting
    }
    expect(waitingIn('waiting')).toBe(true)
    expect(waitingIn('running')).toBe(false)
    expect(waitingIn('failed')).toBe(false)
  })

  it('leaves out what the colour filter leaves out, but keeps its place', () => {
    const filtered = node(
      'n',
      'note',
      {},
      { className: 'react-flow__node cove-node--filtered-out' },
    )
    const spaces = [space('s', ['n', 't'])]
    const [card] = buildSpaceCards(spaces, spaces, [filtered, node('t', 'terminal')], null, words)
    expect(card?.windows.map(window => window.dimmed)).toEqual([true, false])
  })

  it('draws only the outermost Space, which speaks for its children', () => {
    const nodes = [agent('inside', 'running', 100)]
    const spaces = [space('parent', []), space('child', ['inside'], 'parent')]
    const cards = buildSpaceCards(spaces, spaces, nodes, null, words)
    expect(cards.map(card => card.id)).toEqual(['parent'])
    expect(cards[0]?.agents.map(row => row.id)).toEqual(['inside'])
  })

  describe('floor plan', () => {
    // The Space is 1000 by 500 at 100, 100: what its padding leaves is a plan of 976 by 476 at 112, 112.
    const at = (id: string, x: number, y: number, width: number, height: number) =>
      node(id, 'note', { width, height }, { position: { x, y } })
    const plan = (nodes: Node<TerminalNodeData>[]) => {
      const spaces = [
        space(
          's',
          nodes.map(each => each.id),
        ),
      ]
      const [card] = buildSpaceCards(spaces, spaces, nodes, null, words)
      return new Map(
        card?.windows.map(({ id, place }) => [
          id,
          {
            left: Math.round(place.left * 976),
            top: Math.round(place.top * 476),
            right: Math.round((place.left + place.width) * 976),
            bottom: Math.round((place.top + place.height) * 476),
          },
        ]),
      )
    }

    it('is filled by the windows of an arranged Space, whose neighbours share an edge', () => {
      // 24px of padding around them; 24px between the columns and 12px between the rows.
      const blocks = plan([
        at('left', 124, 124, 464, 452),
        at('top', 612, 124, 464, 220),
        at('bottom', 612, 356, 464, 220),
      ])
      expect(blocks.get('left')).toEqual({ left: 0, top: 0, right: 488, bottom: 476 })
      expect(blocks.get('top')).toEqual({ left: 488, top: 0, right: 976, bottom: 238 })
      expect(blocks.get('bottom')).toEqual({ left: 488, top: 238, right: 976, bottom: 476 })
    })

    it('keeps the free ground between windows that stand apart', () => {
      const blocks = plan([at('here', 124, 124, 100, 100), at('there', 624, 324, 100, 100)])
      expect(blocks.get('here')).toEqual({ left: 0, top: 0, right: 124, bottom: 124 })
      expect(blocks.get('there')).toEqual({ left: 500, top: 200, right: 624, bottom: 324 })
    })

    it('ends at the edge of the plan, and overlapping windows grow as if each were alone', () => {
      const blocks = plan([at('wide', 40, 124, 1200, 100), at('over', 124, 204, 100, 100)])
      expect(blocks.get('wide')).toEqual({ left: 0, top: 0, right: 976, bottom: 124 })
      expect(blocks.get('over')).toEqual({ left: 0, top: 80, right: 124, bottom: 204 })
    })
  })

  it('follows the frame a drag previews', () => {
    const spaces = [space('s', [])]
    const preview = { x: 0, y: 0, width: 10, height: 10 }
    const [card] = buildSpaceCards(spaces, spaces, [], new Map([['s', preview]]), words)
    expect(card?.rect).toEqual(preview)
  })
})
