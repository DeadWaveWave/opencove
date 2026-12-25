import { describe, expect, it } from 'vitest'
import type { Node } from '@xyflow/react'
import type { TerminalNodeData, WorkspaceNodeKind } from '../../../types'
import { buildFarTiles } from './farTiles'

const words = { newSession: '新会话', defaultModel: '默认模型' }

function node(
  id: string,
  kind: WorkspaceNodeKind,
  data: Partial<TerminalNodeData> = {},
  extra: Partial<Node<TerminalNodeData>> = {},
): Node<TerminalNodeData> {
  return {
    id,
    position: { x: 100, y: 200 },
    width: 460,
    height: 300,
    data: {
      kind,
      title: `${id} title`,
      status: null,
      width: 460,
      height: 300,
      agent: null,
      ...data,
    },
    ...extra,
  } as Node<TerminalNodeData>
}

describe('far view tiles', () => {
  it('places one tile per expanded window at its canvas frame', () => {
    const note = node('note', 'note', { effectiveLabelColor: 'orange' }, { selected: true })
    const tiles = buildFarTiles([note], words)
    expect(tiles).toEqual([
      {
        id: 'note',
        family: 'knowledge',
        title: 'note title',
        labelColor: 'orange',
        selected: true,
        dimmed: false,
        provider: null,
        data: note.data,
        x: 100,
        y: 200,
        width: 460,
        height: 300,
      },
    ])
    // A card renders again only when its window changed.
    expect(tiles[0]?.data).toBe(note.data)
  })

  it('dims the card of a window that the colour filter leaves out', () => {
    const tiles = buildFarTiles(
      [
        node('match', 'note', {}, { className: 'existing' }),
        node('other', 'note', {}, { className: 'existing cove-node--filtered-out' }),
      ],
      words,
    )
    expect(tiles.map(tile => tile.dimmed)).toEqual([false, true])
  })

  it('leaves collapsed windows, hidden Spaces and hidden nodes to their own presentation', () => {
    const tiles = buildFarTiles(
      [
        node('icon', 'note', { collapsePresentation: { collapsed: true, spaceHidden: false } }),
        node('folded', 'note', { collapsePresentation: { collapsed: true, spaceHidden: true } }),
        node('hidden', 'note', {}, { hidden: true }),
        node('open', 'terminal'),
      ],
      words,
    )
    expect(tiles.map(tile => tile.id)).toEqual(['open'])
    expect(tiles[0]?.family).toBe('shell')
  })

  it('shows which provider runs an agent', () => {
    const [agent] = buildFarTiles(
      [
        node('agent', 'agent', {
          agent: { provider: 'codex' } as TerminalNodeData['agent'],
        }),
      ],
      words,
    )
    expect(agent).toMatchObject({ family: 'ai', provider: 'codex' })
  })

  it('titles an agent like its window header: the logo names the provider, not the title', () => {
    const codex = { provider: 'codex', taskId: null } as unknown as TerminalNodeData['agent']
    const tiles = buildFarTiles(
      [
        node('plain', 'agent', { title: 'codex · 默认模型', agent: codex }),
        node('bare', 'agent', { title: 'codex', agent: codex }),
        node('pinned', 'agent', { title: 'codex · hi', titlePinnedByUser: true, agent: codex }),
        node('linked', 'agent', { title: 'codex · old', agent: codex }),
        node('task', 'task', {
          title: 'Write release notes',
          task: { linkedAgentNodeId: 'linked' } as TerminalNodeData['task'],
        }),
      ],
      words,
    )
    expect(tiles.map(tile => tile.title)).toEqual([
      '新会话',
      '新会话',
      'hi',
      'Write release notes',
      'Write release notes',
    ])
  })

  it('gives a task the window of its agent, while there is one', () => {
    const task = (id: string, linkedAgentNodeId: string | null) =>
      node(id, 'task', { task: { linkedAgentNodeId } as TerminalNodeData['task'] })
    const agent = node('agent', 'agent', {
      agent: { provider: 'codex', taskId: 'linked' } as TerminalNodeData['agent'],
    })
    const tiles = buildFarTiles(
      [task('linked', 'agent'), task('orphan', 'gone'), task('free', null), task('odd', 'free')],
      words,
    )
    expect(tiles.map(tile => tile.linkedAgent)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ])
    const [linked, itself] = buildFarTiles([task('linked', 'agent'), agent], words)
    // The same object until the agent changes, so the card of the task is not drawn for nothing.
    expect(linked?.linkedAgent).toBe(agent.data)
    expect(itself?.linkedAgent).toBeUndefined()
  })

  it('falls back to the measured size when React Flow has not sized the node', () => {
    const [tile] = buildFarTiles(
      [
        node(
          'measured',
          'task',
          {},
          { width: undefined, height: undefined, measured: { width: 320, height: 180 } },
        ),
      ],
      words,
    )
    expect(tile).toMatchObject({ width: 320, height: 180, family: 'plan' })
  })
})
