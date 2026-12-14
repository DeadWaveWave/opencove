// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { deleteNodeForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlDelete'
import { getNodeForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlUseCases'
import type { NodeControlNode } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import type { DeleteNodeInput } from '../../../src/shared/contracts/dto'
import { moveFixture, note } from './nodeControlMove.helpers'

const now = new Date('2026-10-11T01:00:00.000Z')

function fixture() {
  const f = moveFixture()
  const w = f.workspace()
  const extra: NodeControlNode[] = [
    {
      ...note('t1', 100, 400),
      kind: 'task',
      title: 'Fix login',
      task: {
        requirement: 'Review started',
        status: 'doing',
        priority: 'high',
        tags: ['auth'],
        linkedAgentNodeId: null,
        agentSessions: [],
      },
    },
    {
      ...note('w1', 500, 100),
      kind: 'website',
      title: 'Preview',
      task: { url: 'https://example.com/', pinned: true, sessionMode: 'shared', profileId: null },
    },
    {
      ...note('d1', 500, 400),
      kind: 'document',
      title: 'spec.md',
      task: { uri: 'file:///repo/spec.md' },
    },
    { ...note('x1', 100, 600), kind: 'terminal', title: 'Tests', sessionId: null, task: null },
  ]
  w.nodes = [{ ...w.nodes[0], title: 'Scratch', task: { text: 'Review started' } }, ...extra]
  w.spaces[0] = { ...w.spaces[0], nodeIds: ['n1', ...extra.map(node => node.id)] }
  w.spaces[1] = { ...w.spaces[1], nodeIds: [] }
  const get = async (nodeId: string) =>
    (await getNodeForNodeControl({ store: f.store, input: { nodeId } })).node
  const remove = (input: DeleteNodeInput) =>
    deleteNodeForNodeControl({ store: f.store, input, runtime: { killSession: vi.fn() }, now })
  return { ...f, get, remove }
}

describe('node.delete returns the removed content in node.data', () => {
  it('a note, task, website and document row carries node get data read just before', async () => {
    const f = fixture()
    const ids = ['n1', 't1', 'w1', 'd1']
    const before = await Promise.all(ids.map(id => f.get(id)))
    const result = await f.remove({ nodeIds: ids })
    expect(result.changed).toBe(4)
    expect(result.results.map(row => row.node?.data)).toEqual(before.map(node => node.data))
    expect(result.results[0].node?.data).toEqual({ kind: 'note', text: 'Review started' })
  })

  it('the single-node form and a dry run carry the same data', async () => {
    const f = fixture()
    const before = await f.get('n1')
    const preview = await f.remove({ nodeId: 'n1', dryRun: true })
    expect(preview.results[0].node?.data).toEqual(before.data)
    const result = await f.remove({ nodeId: 'n1' })
    expect(result.results[0].node?.data).toEqual(before.data)
  })

  it('a terminal row has no data; a task row keeps linkedAgentNodeId', async () => {
    const f = fixture()
    const result = await f.remove({ nodeIds: ['x1', 't1'], dryRun: true })
    expect(result.results[0].node).not.toHaveProperty('data')
    expect(result.results[1].node).toMatchObject({ linkedAgentNodeId: null })
  })
})
