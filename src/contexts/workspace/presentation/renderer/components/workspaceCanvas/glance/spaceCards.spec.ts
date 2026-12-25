import { describe, expect, it } from 'vitest'
import type { Node } from '@xyflow/react'
import type { TerminalNodeData, WorkspaceNodeKind, WorkspaceSpaceState } from '../../../types'
import type { SpaceVisual } from '../types'
import { buildSpaceCards, countSignals, describeCount } from './spaceCards'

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
  it('lists who needs you first, then failures, then work, then the rest, each in reading order', () => {
    const nodes = [
      agent('quiet', 'standby', 100),
      agent('second', 'running', 400),
      agent('first', 'running', 300),
      agent('broken', 'failed', 500),
      agent('asks', 'waiting', 600),
    ]
    const spaces = [space('s', ['quiet', 'second', 'first', 'broken', 'asks'])]
    const [card] = buildSpaceCards(spaces, spaces, nodes, null, words)
    expect(card?.agents.map(row => row.id)).toEqual(['asks', 'broken', 'first', 'second', 'quiet'])
    expect(countSignals(card?.agents ?? [])).toEqual([
      { signal: 'waiting', count: 1 },
      { signal: 'failed', count: 1 },
      { signal: 'working', count: 2 },
    ])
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
    expect(card?.terminals.map(window => window.id)).toEqual(['t1', 't2'])
  })

  it('counts what is finished and what is not, and what of that waits for a look', () => {
    const task = (id: string, status: string) =>
      node(id, 'task', { task: { status } as TerminalNodeData['task'] })
    const nodes = [
      task('a', 'done'),
      task('b', 'todo'),
      task('c', 'doing'),
      task('d', 'ai_done'),
      task('elsewhere', 'done'),
      node('n', 'note'),
    ]
    const spaces = [space('s', ['a', 'b', 'c', 'd', 'n']), space('empty', [])]
    const cards = buildSpaceCards(spaces, spaces, nodes, null, words)
    expect(cards.map(card => card.tasks)).toEqual([
      { done: 1, open: 3, toReview: 1 },
      { done: 0, open: 0, toReview: 0 },
    ])
    const [card] = cards
    expect(card?.counts.map(count => describeCount(count, card.tasks))).toEqual([
      { text: '1/4', toReview: 1 },
      { text: '1', toReview: 0 },
    ])
  })

  it('is in the state that matters most among its agents', () => {
    const stateWith = (...statuses: TerminalNodeData['status'][]) => {
      const nodes = statuses.map((status, index) => agent(`a${index}`, status, 100 * index))
      const spaces = [
        space(
          's',
          nodes.map(({ id }) => id),
        ),
      ]
      return buildSpaceCards(spaces, spaces, nodes, null, words)[0]?.state
    }
    expect(stateWith('running', 'failed', 'waiting')).toBe('waiting')
    expect(stateWith('running', 'failed')).toBe('failed')
    expect(stateWith('standby', 'running')).toBe('working')
    expect(stateWith('standby')).toBe('idle')
    expect(stateWith()).toBe('idle')
  })

  it('still lists a window the colour filter leaves out, and says so', () => {
    const className = 'react-flow__node cove-node--filtered-out'
    const nodes = [
      { ...agent('out', 'running', 100), className },
      agent('in', 'running', 200),
      node('note', 'note', {}, { className }),
      node('terminal', 'terminal'),
    ]
    const spaces = [
      space(
        's',
        nodes.map(({ id }) => id),
      ),
    ]
    const [card] = buildSpaceCards(spaces, spaces, nodes, null, words)
    const dimmed = [...(card?.agents ?? []), ...(card?.windows ?? [])]
    expect(dimmed.map(window => [window.id, window.dimmed])).toEqual([
      ['out', true],
      ['in', false],
      ['note', true],
      ['terminal', false],
    ])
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
