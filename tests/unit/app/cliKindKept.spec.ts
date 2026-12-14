// @vitest-environment node
/**
 * The kind the caller named is kept and checked: an unknown "<kind> <verb>" command is answered
 * with the node command carrying --kind; beside --node, --kind asserts the named nodes' kind
 * before any write; and delete and move send the kinds to the Worker as `expectedKinds` when it
 * advertises that input, so it re-checks them in the write itself.
 */
import { describe, expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, node, project, space } from './cliIdentity.helpers'

const review = { ...space, id: 'space-review1', name: 'Review' }
const frame = { x: 0, y: 0, width: 200, height: 160 }
const item = (id: string, title: string, kind: string) => ({
  ...node,
  id,
  title,
  kind,
  spaceId: space.id,
  data: { kind },
  frame,
})
const nodes = [
  item(node.id, node.title, 'terminal'),
  item('node-spec001', 'Spec', 'task'),
  item('node-plan001', 'Plan', 'note'),
  item('node-draft01', 'Draft', 'note'),
]

/**
 * `convertedAfterFirstRead`: the node reads as its own kind once, then as this kind (converted
 * between the CLI's check of the set and its write of that node).
 */
function world(v2 = true, convertedAfterFirstRead: Record<string, string> = {}) {
  const reads = new Map<string, number>()
  const f = identityFixture()
  f.values['space.list'] = { projectId: project.id, spaces: [space, review] }
  if (!v2) {
    f.values['system.capabilities'] = { features: { nodeLineageV1: true } }
  }
  f.values['node.move'] = { changed: true, revision: 4, nodes: [], spaces: [], warnings: [] }
  f.values['node.delete'] = { nodeId: 'x', revision: 4 }
  const fallback = f.io.fetch
  f.io.fetch = async (url, init) => {
    const request = JSON.parse(String(init?.body ?? 'null'))
    const answer = (value: unknown) => {
      f.requests.push(request)
      return new Response(JSON.stringify(value))
    }
    const p = request?.payload ?? {}
    if (request?.id === 'node.list') {
      const spaceId = p.space?.spaceId
      return answer({
        ok: true,
        value: {
          projectId: project.id,
          spaceId: spaceId ?? null,
          revision: 3,
          nodes: nodes.filter(
            n => (!spaceId || n.spaceId === spaceId) && (!p.kind || n.kind === p.kind),
          ),
        },
      })
    }
    if (request?.id === 'node.get') {
      const read = (reads.get(p.nodeId) ?? 0) + 1
      reads.set(p.nodeId, read)
      const stored = nodes.find(n => n.id === p.nodeId)
      const later = convertedAfterFirstRead[p.nodeId]
      const found =
        stored && later && read > 1 ? { ...stored, kind: later, data: { kind: later } } : stored
      return answer(
        found
          ? { ok: true, value: { node: found } }
          : { ok: false, error: { code: 'node.not_found' } },
      )
    }
    if (request?.id === 'node.update') {
      return answer({
        ok: true,
        value: { changed: true, revision: 4, node: nodes.find(n => n.id === p.nodeId) },
      })
    }
    return fallback(url, init)
  }
  return f
}

const sent = (f: ReturnType<typeof world>, id: string) =>
  f.requests.filter(r => r.id === id).map(r => r.payload)
const WRITES = ['node.delete', 'node.move', 'node.update']

describe('an unknown command named after a node kind keeps that kind', () => {
  it.each([
    {
      argv: ['note', 'rename', 'Spec', 'Revised'],
      next: ['opencove node update --node Spec --title Revised --kind note'],
    },
    {
      argv: ['note', 'move', 'Plan', '--to', 'Review'],
      next: ['opencove node move --node Plan --to Review --kind note'],
    },
    {
      argv: ['delete', 'note', 'Spec'],
      next: [
        'opencove node delete --node Spec --kind note --dry-run',
        'opencove node delete --node Spec --kind note',
      ],
    },
    {
      argv: ['terminal', 'close', '--all', '--spawned-by', '@self'],
      next: [
        'opencove node delete --spawned-by "@self" --all --kind terminal --dry-run',
        'opencove node delete --spawned-by "@self" --all --kind terminal',
        'opencove terminal stop --help',
      ],
    },
    {
      // The --kind of node convert is the new kind, not the kind of its target: it is left out.
      argv: ['note', 'convert', 'Spec'],
      next: ['opencove node convert --node Spec'],
    },
  ])('$argv', async ({ argv, next }) => {
    const f = world()
    expect(await run(argv, f.io)).toBe(2)
    expect(f.error()).toMatchObject({ code: 'cli.usage', next })
    expect(f.requests).toEqual([])
  })
})

describe('--kind beside --node asserts the kind before any write', () => {
  const refusal = {
    code: 'node.unsupported_operation',
    message: '"Spec" is a task, not a note. Nothing was changed.',
    details: { nodeId: 'node-spec001', kind: 'task' },
  }

  it.each([
    [['node', 'delete', '--node', 'Spec', '--kind', 'note']],
    [['node', 'move', '--node', 'Spec', '--kind', 'note', '--to', 'Review']],
    [['node', 'update', '--node', 'Spec', '--kind', 'note', '--title', 'Revised']],
    [['node', 'move', '--node', 'Plan', '--node', 'Spec', '--kind', 'note', '--to', 'Review']],
    [['node', 'delete', '--node', 'Plan', '--node', 'Spec', '--kind', 'note']],
  ])('%j refuses and writes nothing', async argv => {
    const f = world()
    expect(await run(argv, f.io)).toBe(1)
    expect(f.error()).toMatchObject(refusal)
    expect(f.requests.filter(r => WRITES.includes(r.id))).toEqual([])
  })

  it.each([
    {
      argv: ['node', 'delete', '--node', 'Plan', '--kind', 'note'],
      write: 'node.delete',
      payload: { nodeId: 'node-plan001' },
    },
    {
      argv: ['node', 'move', '--node', 'Plan', '--kind', 'note', '--to', 'Review'],
      write: 'node.move',
      payload: { nodeIds: ['node-plan001'], to: { kind: 'space', spaceId: review.id } },
    },
    {
      argv: ['node', 'update', '--node', 'Plan', '--kind', 'note', '--title', 'Revised'],
      write: 'node.update',
      payload: { kind: 'note', nodeId: 'node-plan001', title: 'Revised' },
    },
  ])('$argv writes when the kind matches', async ({ argv, write, payload }) => {
    const f = world()
    expect(await run(argv, f.io)).toBe(0)
    expect(sent(f, write)).toEqual([expect.objectContaining(payload)])
  })

  it('a set update of nodes that are all of the kind writes each', async () => {
    const f = world()
    const argv = ['node', 'update', '--node', 'Plan', '--node', 'Draft', '--kind', 'note']
    expect(await run([...argv, '--color', 'green'], f.io)).toBe(0)
    expect(sent(f, 'node.update').map(p => p.nodeId)).toEqual(['node-plan001', 'node-draft01'])
    expect(JSON.parse(f.out())).toMatchObject({ changed: 2, failed: 0 })
  })

  it('a set update re-reads each node: one converted since the check is a failed row', async () => {
    const f = world(true, { 'node-draft01': 'task' })
    const argv = ['node', 'update', '--node', 'Plan', '--node', 'Draft', '--node', 'node-text001']
    nodes.push(item('node-text001', 'Text', 'note'))
    try {
      expect(await run([...argv, '--kind', 'note', '--color', 'green'], f.io)).toBe(1)
    } finally {
      nodes.pop()
    }
    expect(sent(f, 'node.update').map(p => p.nodeId)).toEqual(['node-plan001', 'node-text001'])
    const out = JSON.parse(f.out())
    expect(out).toMatchObject({ changed: 2, failed: 1 })
    expect(out.results).toEqual([
      expect.objectContaining({ target: 'node-plan001', ok: true }),
      expect.objectContaining({
        target: 'node-draft01',
        ok: false,
        changed: false,
        node: { id: 'node-draft01', kind: 'task', title: 'Draft' },
        error: {
          code: 'node.unsupported_operation',
          message: '"Draft" is a task, not a note. Nothing was changed.',
        },
      }),
      expect.objectContaining({ target: 'node-text001', ok: true }),
    ])
  })
})

describe('delete and move send the named kinds as expectedKinds', () => {
  it.each([
    {
      argv: ['node', 'delete', '--node', 'Plan', '--kind', 'note'],
      write: 'node.delete',
      payload: { nodeId: 'node-plan001' },
    },
    {
      argv: ['node', 'delete', '--node', 'Plan', '--node', 'Draft', '--kind', 'note'],
      write: 'node.delete',
      payload: { nodeIds: ['node-plan001', 'node-draft01'] },
    },
    {
      argv: ['node', 'delete', '--kind', 'note', '--all'],
      write: 'node.delete',
      payload: { nodeIds: ['node-plan001', 'node-draft01'] },
    },
    {
      argv: ['node', 'move', '--node', 'Plan', '--kind', 'note', '--to', 'Review'],
      write: 'node.move',
      payload: { nodeIds: ['node-plan001'] },
    },
    {
      argv: [
        'node',
        'move',
        '--node',
        'Plan',
        '--node',
        'Draft',
        '--kind',
        'note',
        '--to',
        'Review',
      ],
      write: 'node.move',
      payload: { nodeIds: ['node-plan001', 'node-draft01'] },
    },
    {
      argv: ['node', 'move', '--kind', 'note', '--all', '--to', 'Review'],
      write: 'node.move',
      payload: { nodeIds: ['node-plan001', 'node-draft01'] },
    },
  ])('$argv', async ({ argv, write, payload }) => {
    const f = world()
    expect(await run(argv, f.io)).toBe(0)
    expect(sent(f, write)).toEqual([
      expect.objectContaining({ ...payload, expectedKinds: ['note'] }),
    ])
  })

  // A Worker that does not advertise the input gets the same write without it. (Several nodes on
  // node delete need that Worker generation anyway, so only the one-node delete is here.)
  it.each([
    {
      argv: ['node', 'delete', '--node', 'Plan', '--kind', 'note'],
      write: 'node.delete',
      payload: { nodeId: 'node-plan001' },
    },
    {
      argv: [
        'node',
        'move',
        '--node',
        'Plan',
        '--node',
        'Draft',
        '--kind',
        'note',
        '--to',
        'Review',
      ],
      write: 'node.move',
      payload: { nodeIds: ['node-plan001', 'node-draft01'] },
    },
    {
      argv: ['node', 'move', '--kind', 'note', '--all', '--to', 'Review'],
      write: 'node.move',
      payload: { nodeIds: ['node-plan001', 'node-draft01'] },
    },
  ])('$argv to a Worker without the input', async ({ argv, write, payload }) => {
    const f = world(false)
    expect(await run(argv, f.io)).toBe(0)
    expect(sent(f, write)).toEqual([expect.objectContaining(payload)])
    expect(sent(f, write)[0]).not.toHaveProperty('expectedKinds')
  })

  it.each([
    [['node', 'delete', '--node', 'Plan'], 'node.delete'],
    [['node', 'delete', '--node', 'Plan', '--node', 'Draft'], 'node.delete'],
    [['node', 'move', '--node', 'Plan', '--to', 'Review'], 'node.move'],
    [['node', 'move', '--title', 'Plan', '--all', '--to', 'Review'], 'node.move'],
  ])('%j without --kind sends none', async (argv, write) => {
    const f = world()
    expect(await run(argv, f.io)).toBe(0)
    expect(sent(f, write)).toHaveLength(1)
    expect(sent(f, write)[0]).not.toHaveProperty('expectedKinds')
  })
})

describe('the Worker refuses a node that changed kind after the CLI read it', () => {
  it.each([
    { argv: ['node', 'delete', '--node', 'Plan', '--kind', 'note'], write: 'node.delete' },
    {
      argv: ['node', 'move', '--node', 'Plan', '--kind', 'note', '--to', 'Review'],
      write: 'node.move',
    },
  ])('$write: its sentence is the message and next reads the node', async ({ argv, write }) => {
    const f = world()
    const fallback = f.io.fetch
    f.io.fetch = async (url, init) => {
      const request = JSON.parse(String(init?.body ?? 'null'))
      if (request?.id !== write) {
        return fallback(url, init)
      }
      f.requests.push(request)
      return new Response(
        JSON.stringify({
          ok: false,
          error: {
            code: 'node.unsupported_operation',
            debugMessage: 'Node "node-plan001" is a task, not a note. Nothing was changed.',
            details: {
              reason: 'unexpected_kind',
              nodeId: 'node-plan001',
              kind: 'task',
              expectedKinds: ['note'],
            },
          },
        }),
      )
    }
    expect(await run(argv, f.io)).toBe(1)
    expect(sent(f, write)).toEqual([expect.objectContaining({ expectedKinds: ['note'] })])
    expect(f.error()).toMatchObject({
      code: 'node.unsupported_operation',
      message: 'Node "node-plan001" is a task, not a note. Nothing was changed.',
      hint: 'The node is not of the kind this command named. Read it with the next command.',
      next: ['opencove node get --node node-plan001'],
      details: { reason: 'unexpected_kind', kind: 'task', expectedKinds: ['note'] },
    })
  })
})
