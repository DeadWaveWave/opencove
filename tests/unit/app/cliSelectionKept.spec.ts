// @vitest-environment node
/**
 * A filtered set write sends what it selected with, so the Worker writes only targets that still
 * match it when it commits: the kinds, --state, --title, and the Spaces of the selected nodes when
 * the filter looked in one Space or on the root canvas (not across the whole project). Named nodes
 * (--node) carry only the kinds. A Worker that predates these inputs gets the write without them.
 */
import { describe, expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, node, project, space, who } from './cliIdentity.helpers'

const review = { ...space, id: 'space-review1', name: 'Review' }
const frame = { x: 0, y: 0, width: 200, height: 160 }
type Item = {
  id: string
  title: string
  kind: string
  spaceId: string | null
  status?: string
  data: Record<string, unknown>
}
const item = (
  id: string,
  title: string,
  kind: string,
  spaceId: string | null,
  state?: string,
): Item => ({
  ...node,
  id,
  title,
  kind,
  spaceId,
  frame,
  ...(kind === 'agent' ? { status: state } : {}),
  data: { kind, ...(kind === 'task' ? { status: state } : {}) },
})

const items = [
  item('note-main01', 'Draft A', 'note', space.id),
  item('note-main02', 'Draft B', 'note', space.id),
  item('note-revw01', 'Draft A', 'note', review.id),
  item('note-root01', 'Draft A', 'note', null),
  item('task-done01', 'Fix login', 'task', space.id, 'done'),
  item('task-todo01', 'Ship', 'task', space.id, 'todo'),
  item('task-done02', 'Docs', 'task', null, 'done'),
  item('agent-run01', 'Builder', 'agent', space.id, 'running'),
  item('agent-stp01', 'Reviewer', 'agent', space.id, 'stopped'),
]

/** `deleteRow`: how the Worker answers one delete target (default: deleted). */
function world({
  root = false,
  v2 = true,
  deleteRow,
  updateError,
}: {
  root?: boolean
  v2?: boolean
  deleteRow?: (target: string) => Record<string, unknown> | undefined
  updateError?: (nodeId: string) => Record<string, unknown> | undefined
} = {}) {
  const f = identityFixture()
  const all = [item(node.id, node.title, 'terminal', root ? null : space.id), ...items]
  f.values['space.list'] = { projectId: project.id, spaces: [space, review] }
  f.values['node.move'] = { changed: true, revision: 4, nodes: [], spaces: [], warnings: [] }
  if (!v2) {
    f.values['system.capabilities'] = { features: { nodeLineageV1: true } }
  }
  if (root) {
    f.values['system.whoami'] = { ...who, spaceId: null }
    delete f.io.env.OPENCOVE_SPACE_ID
  }
  const fallback = f.io.fetch
  f.io.fetch = async (url, init) => {
    const request = JSON.parse(String(init?.body ?? 'null'))
    const answer = (value: unknown) => {
      f.requests.push(request)
      return new Response(JSON.stringify(value))
    }
    const p = request?.payload ?? {}
    const find = (id: unknown) => all.find(n => n.id === id)
    if (request?.id === 'node.list') {
      const spaceId = p.space?.spaceId
      return answer({
        ok: true,
        value: {
          projectId: project.id,
          spaceId: spaceId ?? null,
          revision: 3,
          nodes: all.filter(
            n => (!spaceId || n.spaceId === spaceId) && (!p.kind || n.kind === p.kind),
          ),
        },
      })
    }
    if (request?.id === 'node.get') {
      const found = find(p.nodeId)
      return answer(
        found
          ? { ok: true, value: { node: found } }
          : { ok: false, error: { code: 'node.not_found' } },
      )
    }
    if (request?.id === 'node.delete') {
      const results = ((p.nodeIds as string[] | undefined) ?? [p.nodeId]).map(target => {
        const found = find(target)!
        const summary = { id: target, kind: found.kind, title: found.title }
        return (
          deleteRow?.(target) ?? { target, ok: true, changed: true, node: summary, session: 'none' }
        )
      })
      return answer({
        ok: true,
        value: {
          changed: results.filter(row => row.changed).length,
          failed: results.filter(row => !row.ok).length,
          dryRun: p.dryRun === true,
          requiresIncludingSelf: false,
          revision: 4,
          results,
          warnings: [],
        },
      })
    }
    if (request?.id === 'node.update') {
      const error = updateError?.(p.nodeId)
      return answer(
        error
          ? { ok: false, error }
          : { ok: true, value: { changed: true, revision: 4, node: find(p.nodeId) } },
      )
    }
    return fallback(url, init)
  }
  return f
}

type World = ReturnType<typeof world>
const sent = (f: World, id: string) => f.requests.filter(r => r.id === id).map(r => r.payload)
const FIELDS = ['expectedKinds', 'expectedState', 'expectedTitles', 'expectedSpaceIds']
/** The precondition fields of every write request of this operation. */
const preconditions = (f: World, id: string) =>
  sent(f, id).map(payload =>
    Object.fromEntries(Object.entries(payload).filter(([key]) => FIELDS.includes(key))),
  )

const VERBS = {
  delete: { argv: ['node', 'delete'], write: 'node.delete' },
  move: { argv: ['node', 'move', '--to', 'Review'], write: 'node.move' },
  update: { argv: ['node', 'update', '--color', 'green'], write: 'node.update' },
} as const

describe('each set verb sends the Space its filter looked in', () => {
  it.each(Object.entries(VERBS))('%s from a caller in Space Main', async (_, verb) => {
    const f = world()
    expect(await run([...verb.argv, '--kind', 'note', '--all'], f.io)).toBe(0)
    const expected = { expectedKinds: ['note'], expectedSpaceIds: [space.id] }
    for (const fields of preconditions(f, verb.write)) {
      expect(fields).toEqual(expected)
    }
    expect(sent(f, verb.write).length).toBeGreaterThan(0)
  })

  it.each([
    ['delete', VERBS.delete],
    ['update', VERBS.update],
  ] as const)('%s with --space Review', async (_, verb) => {
    const f = world()
    expect(await run([...verb.argv, '--kind', 'note', '--all', '--space', 'Review'], f.io)).toBe(0)
    expect(preconditions(f, verb.write)).toEqual([
      { expectedKinds: ['note'], expectedSpaceIds: [review.id] },
    ])
  })

  it('move with --space Review (the move goes to Main)', async () => {
    const f = world()
    const argv = ['node', 'move', '--kind', 'note', '--all', '--space', 'Review', '--to', 'Main']
    expect(await run(argv, f.io)).toBe(0)
    expect(preconditions(f, 'node.move')).toEqual([
      { expectedKinds: ['note'], expectedSpaceIds: [review.id] },
    ])
  })

  it.each([
    ['delete', VERBS.delete],
    ['update', VERBS.update],
  ] as const)('%s with --root-canvas', async (_, verb) => {
    const f = world()
    expect(await run([...verb.argv, '--kind', 'note', '--all', '--root-canvas'], f.io)).toBe(0)
    expect(preconditions(f, verb.write)).toEqual([
      { expectedKinds: ['note'], expectedSpaceIds: [null] },
    ])
  })

  it.each(Object.entries(VERBS))('%s from a caller on the root canvas', async (_, verb) => {
    const f = world({ root: true })
    expect(await run([...verb.argv, '--kind', 'note', '--all'], f.io)).toBe(0)
    expect(preconditions(f, verb.write)).toEqual([
      { expectedKinds: ['note'], expectedSpaceIds: [null] },
    ])
  })

  it.each(Object.entries(VERBS))('%s with --project: no Space is sent', async (_, verb) => {
    const f = world()
    const argv = [...verb.argv, '--kind', 'note', '--all', '--project', '@self']
    expect(await run(argv, f.io)).toBe(0)
    const fields = preconditions(f, verb.write)
    expect(fields.length).toBeGreaterThan(0)
    for (const each of fields) {
      expect(each).toEqual({ expectedKinds: ['note'] })
    }
  })
})

describe('--state and --title go with the write', () => {
  it('node delete --kind task --state done', async () => {
    const f = world()
    expect(await run(['node', 'delete', '--kind', 'task', '--state', 'done', '--all'], f.io)).toBe(
      0,
    )
    expect(sent(f, 'node.delete')).toEqual([
      {
        nodeId: 'task-done01',
        expectedKinds: ['task'],
        expectedState: 'done',
        expectedSpaceIds: [space.id],
      },
    ])
  })

  it('node delete --title (repeated) across the project', async () => {
    const f = world()
    const argv = ['node', 'delete', '--kind', 'note', '--title', 'draft a', '--title', 'Draft B']
    expect(await run([...argv, '--all', '--project', '@self'], f.io)).toBe(0)
    expect(sent(f, 'node.delete')).toEqual([
      {
        nodeIds: ['note-main01', 'note-main02', 'note-revw01', 'note-root01'],
        expectedKinds: ['note'],
        expectedTitles: ['draft a', 'Draft B'],
      },
    ])
  })

  it('node move --title', async () => {
    const f = world()
    expect(await run(['node', 'move', '--title', 'Draft A', '--all', '--to', 'Review'], f.io)).toBe(
      0,
    )
    expect(preconditions(f, 'node.move')).toEqual([
      { expectedTitles: ['Draft A'], expectedSpaceIds: [space.id] },
    ])
  })

  it('node update --state', async () => {
    const f = world()
    const argv = ['node', 'update', '--kind', 'task', '--state', 'todo', '--all', '--color', 'red']
    expect(await run(argv, f.io)).toBe(0)
    expect(sent(f, 'node.update')).toEqual([
      expect.objectContaining({
        nodeId: 'task-todo01',
        expectedKinds: ['task'],
        expectedState: 'todo',
        expectedSpaceIds: [space.id],
      }),
    ])
  })

  it('agent stop --state --title closes through node.delete with the agent kind', async () => {
    const f = world()
    const argv = ['agent', 'stop', '--state', 'running', '--title', 'builder', '--all']
    expect(await run(argv, f.io)).toBe(0)
    expect(sent(f, 'node.delete')).toEqual([
      {
        nodeIds: ['agent-run01'],
        expectedKinds: ['agent'],
        expectedState: 'running',
        expectedTitles: ['builder'],
        expectedSpaceIds: [space.id],
      },
    ])
  })

  it('agent stop with several --node carries the agent kind only', async () => {
    const f = world()
    const argv = ['agent', 'stop', '--node', 'agent-run01', '--node', 'agent-stp01']
    expect(await run(argv, f.io)).toBe(0)
    expect(preconditions(f, 'node.delete')).toEqual([{ expectedKinds: ['agent'] }])
  })
})

describe('named nodes and older Workers', () => {
  it.each([
    [['node', 'delete', '--node', 'note-main01', '--node', 'note-revw01', '--kind', 'note']],
    [['node', 'move', '--node', 'note-main01', '--kind', 'note', '--to', 'Review']],
  ])('%j sends the kinds only', async argv => {
    const f = world()
    expect(await run(argv, f.io)).toBe(0)
    expect(preconditions(f, argv[1] === 'delete' ? 'node.delete' : 'node.move')).toEqual([
      { expectedKinds: ['note'] },
    ])
  })

  it('a set update with --node sends no precondition (the kind field is checked already)', async () => {
    const f = world()
    const argv = ['node', 'update', '--node', 'note-main01', '--node', 'note-main02']
    expect(await run([...argv, '--color', 'green'], f.io)).toBe(0)
    expect(preconditions(f, 'node.update')).toEqual([{}, {}])
  })

  it.each([
    [['node', 'delete', '--node', 'note-main01', '--kind', 'note']],
    [['node', 'move', '--kind', 'task', '--state', 'done', '--all', '--to', 'Review']],
    [['node', 'move', '--title', 'Draft A', '--all', '--to', 'Review']],
    // --color needs that Worker generation itself: --width is one an older Worker takes.
    [['node', 'update', '--kind', 'note', '--all', '--width', '300']],
  ])('%j to a Worker without the inputs sends none', async argv => {
    const f = world({ v2: false })
    expect(await run(argv, f.io)).toBe(0)
    const write = `node.${argv[1]}`
    expect(sent(f, write).length).toBeGreaterThan(0)
    for (const fields of preconditions(f, write)) {
      expect(fields).toEqual({})
    }
  })
})

describe('a target the Worker kept is a failed row', () => {
  it('node delete prints the Worker row and exits with the partial-failure code', async () => {
    const message = 'Task "Fix login" is todo now, not done. It was not deleted.'
    const f = world({
      deleteRow: target =>
        target === 'task-done01'
          ? {
              target,
              ok: false,
              changed: false,
              node: { id: target, kind: 'task', title: 'Fix login' },
              error: { code: 'node.unsupported_operation', reason: 'unexpected_state', message },
            }
          : undefined,
    })
    const argv = ['node', 'delete', '--kind', 'task', '--state', 'done', '--all']
    expect(await run([...argv, '--project', '@self'], f.io)).toBe(1)
    expect(sent(f, 'node.delete')).toEqual([
      expect.objectContaining({ nodeIds: ['task-done01', 'task-done02'], expectedState: 'done' }),
    ])
    const out = JSON.parse(f.out())
    expect(out).toMatchObject({ changed: 1, failed: 1 })
    expect(out.results).toEqual([
      expect.objectContaining({
        target: 'task-done01',
        ok: false,
        changed: false,
        error: { code: 'node.unsupported_operation', reason: 'unexpected_state', message },
      }),
      expect.objectContaining({ target: 'task-done02', ok: true, changed: true }),
    ])
  })

  it('agent stop shows the kept agent the same way', async () => {
    const message = 'Agent "Builder" is standby now, not running. It was not deleted.'
    const f = world({
      deleteRow: target => ({
        target,
        ok: false,
        changed: false,
        node: { id: target, kind: 'agent', title: 'Builder' },
        error: { code: 'node.unsupported_operation', reason: 'unexpected_state', message },
      }),
    })
    expect(await run(['agent', 'stop', '--state', 'running', '--all'], f.io)).toBe(1)
    expect(JSON.parse(f.out()).results).toEqual([
      expect.objectContaining({
        target: 'agent-run01',
        ok: false,
        error: expect.objectContaining({ message }),
      }),
    ])
  })

  it('node update: a refused target is its failed row and the others are written', async () => {
    const f = world({
      updateError: nodeId =>
        nodeId === 'note-main01'
          ? {
              code: 'node.unsupported_operation',
              debugMessage: 'Note "Draft A" is in another Space now. Nothing was changed.',
              details: {
                reason: 'unexpected_space',
                nodeId,
                kind: 'note',
                spaceId: review.id,
                expectedSpaceIds: [space.id],
              },
            }
          : undefined,
    })
    expect(await run(['node', 'update', '--kind', 'note', '--all', '--color', 'green'], f.io)).toBe(
      1,
    )
    expect(sent(f, 'node.update').map(p => p.nodeId)).toEqual(['note-main01', 'note-main02'])
    const out = JSON.parse(f.out())
    expect(out).toMatchObject({ changed: 1, failed: 1 })
    expect(out.results).toEqual([
      expect.objectContaining({
        target: 'note-main01',
        ok: false,
        changed: false,
        error: {
          code: 'node.unsupported_operation',
          reason: 'unexpected_space',
          message: 'Note "Draft A" is in another Space now. Nothing was changed.',
        },
      }),
      expect.objectContaining({ target: 'note-main02', ok: true }),
    ])
  })
})

describe("a write whose one target changed is refused in the Worker's words", () => {
  const refusals = [
    {
      reason: 'unexpected_space',
      sentence: 'Task "Fix login" is in another Space now. Nothing was changed.',
      details: { spaceId: review.id, expectedSpaceIds: [space.id] },
      hint: 'The node left the Space this command selected in after it was listed. Read it with the next command.',
    },
    {
      reason: 'unexpected_state',
      sentence: 'Task "Fix login" is todo now, not done. Nothing was changed.',
      details: { state: 'todo', expectedState: 'done' },
      hint: 'The node changed state after this command selected it. Read it with the next command.',
    },
    {
      reason: 'unexpected_title',
      sentence: 'Task "Fix login" is titled "Fix sign-in" now. Nothing was changed.',
      details: { title: 'Fix sign-in', expectedTitles: ['Fix login'] },
      hint: 'The node was renamed after this command selected it. Read it with the next command.',
    },
  ]
  const writes = [
    // One match: the one-node delete, which the Worker refuses as a whole.
    {
      argv: ['node', 'delete', '--kind', 'task', '--state', 'done', '--title', 'Fix login'],
      write: 'node.delete',
    },
    // A move is one write: all of its nodes or none.
    {
      argv: ['node', 'move', '--kind', 'task', '--state', 'done', '--to', 'Review'],
      write: 'node.move',
    },
  ]
  const cases = writes.flatMap(w =>
    refusals.map(r => ({ ...w, ...r, name: `${w.write} ${r.reason}` })),
  )

  it.each(cases)('$name', async ({ argv, write, reason, sentence, details, hint }) => {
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
            debugMessage: sentence,
            details: { reason, nodeId: 'task-done01', kind: 'task', ...details },
          },
        }),
      )
    }
    expect(await run([...argv, '--all'], f.io)).toBe(1)
    expect(sent(f, write)).toHaveLength(1)
    expect(f.error()).toMatchObject({
      code: 'node.unsupported_operation',
      message: sentence,
      hint,
      next: ['opencove node get --node task-done01'],
      details: { reason, nodeId: 'task-done01', ...details },
    })
  })
})
