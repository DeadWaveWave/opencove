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
    expect(card?.outlines).toHaveLength(3)
    expect(card?.outlines[0]).toMatchObject({ left: 0, top: 0, width: 0.5, height: 0.5 })
  })

  it('draws only the outermost Space, which speaks for its children', () => {
    const nodes = [agent('inside', 'running', 100)]
    const spaces = [space('parent', []), space('child', ['inside'], 'parent')]
    const cards = buildSpaceCards(spaces, spaces, nodes, null, words)
    expect(cards.map(card => card.id)).toEqual(['parent'])
    expect(cards[0]?.agents.map(row => row.id)).toEqual(['inside'])
  })

  it('follows the frame a drag previews', () => {
    const spaces = [space('s', [])]
    const preview = { x: 0, y: 0, width: 10, height: 10 }
    const [card] = buildSpaceCards(spaces, spaces, [], new Map([['s', preview]]), words)
    expect(card?.rect).toEqual(preview)
  })
})
