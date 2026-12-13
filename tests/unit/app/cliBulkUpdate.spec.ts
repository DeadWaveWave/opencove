// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, project, space } from './cliIdentity.helpers'

const frame = { x: 0, y: 0, width: 200, height: 160 }
const task = (id: string, status: string, labelColor?: string) => ({
  id,
  projectId: project.id,
  spaceId: space.id,
  kind: 'task',
  title: `Task ${id}`,
  frame,
  data: { status },
  ...(labelColor ? { labelColor } : {}),
})
const nodes = [
  task('node-aaaaaa1', 'todo'),
  task('node-bbbbbb2', 'doing'),
  task('node-cccccc3', 'todo', 'red'),
  {
    id: 'node-dddddd4',
    projectId: project.id,
    spaceId: space.id,
    kind: 'image',
    title: 'Logo',
    frame,
    data: { kind: 'image', content: null },
  },
]

/** A Worker double whose node.get and node.update answer per node. */
function fixture(fail: string[] = []) {
  const f = identityFixture(true)
  f.values['node.list'] = { projectId: project.id, spaceId: space.id, revision: 4, nodes }
  const original = f.io.fetch!
  f.io.fetch = async (url, init) => {
    const request = JSON.parse(String(init?.body ?? '{}'))
    const byId = nodes.find(item => item.id === request.payload?.nodeId)
    if (request.id === 'node.get' && byId) {
      f.requests.push(request)
      return new Response(JSON.stringify({ ok: true, value: { node: byId } }))
    }
    if (request.id === 'node.update' && byId) {
      f.requests.push(request)
      if (fail.includes(byId.id)) {
        return new Response(
          JSON.stringify({
            ok: false,
            error: { code: 'layout.would_overlap', debugMessage: 'Would overlap.' },
          }),
        )
      }
      if (request.payload.dryRun) {
        // The Worker's preview: changed only when the colour differs; nothing written.
        const changed = request.payload.labelColorOverride !== byId.labelColor
        return new Response(
          JSON.stringify({ ok: true, value: { changed, dryRun: true, revision: 4, node: byId } }),
        )
      }
      return new Response(
        JSON.stringify({ ok: true, value: { changed: true, revision: 9, node: byId } }),
      )
    }
    return original(url, init)
  }
  const sent = (id: string) => f.requests.filter(r => r.id === id).map(r => r.payload)
  return { ...f, sent }
}

it('updates several --node targets, one write each, with per-target rows', async () => {
  const f = fixture()
  expect(
    await run(
      ['node', 'update', '--node', 'node-aaaaaa1', '--node', 'node-bbbbbb2', '--color', 'red'],
      f.io,
    ),
  ).toBe(0)
  expect(f.sent('node.update')).toEqual([
    { kind: 'task', nodeId: 'node-aaaaaa1', labelColorOverride: 'red' },
    { kind: 'task', nodeId: 'node-bbbbbb2', labelColorOverride: 'red' },
  ])
  expect(JSON.parse(f.out())).toMatchObject({
    changed: 2,
    failed: 0,
    dryRun: false,
    revision: 9,
    results: [
      {
        target: 'node-aaaaaa1',
        ok: true,
        changed: true,
        node: { id: 'node-aaaaaa1', kind: 'task', title: 'Task node-aaaaaa1' },
      },
      { target: 'node-bbbbbb2', ok: true, changed: true },
    ],
  })
})

it('colours the todo tasks of the caller Space with a confirmed filter', async () => {
  const f = fixture()
  expect(
    await run(
      ['node', 'update', '--kind', 'task', '--state', 'todo', '--color', 'red', '--all'],
      f.io,
    ),
  ).toBe(0)
  expect(f.sent('node.list')[0]).toEqual({
    kind: 'task',
    space: { kind: 'spaceId', spaceId: space.id },
  })
  expect(f.sent('node.update').map(input => input.nodeId)).toEqual(['node-aaaaaa1', 'node-cccccc3'])
  expect(JSON.parse(f.out())).toMatchObject({
    scope: { space: { id: space.id } },
    elsewhere: 0,
  })
})

it('a dry run asks the Worker for each row and counts only the nodes that would change', async () => {
  const f = fixture()
  expect(
    await run(
      [
        'node',
        'update',
        '--kind',
        'task',
        '--state',
        'todo',
        '--color',
        'red',
        '--all',
        '--dry-run',
      ],
      f.io,
    ),
  ).toBe(0)
  expect(f.sent('node.update')).toEqual([
    {
      kind: 'task',
      nodeId: 'node-aaaaaa1',
      labelColorOverride: 'red',
      dryRun: true,
      expectedKinds: ['task'],
      expectedState: 'todo',
      expectedSpaceIds: [space.id],
    },
    {
      kind: 'task',
      nodeId: 'node-cccccc3',
      labelColorOverride: 'red',
      dryRun: true,
      expectedKinds: ['task'],
      expectedState: 'todo',
      expectedSpaceIds: [space.id],
    },
  ])
  expect(JSON.parse(f.out())).toMatchObject({
    changed: 1,
    dryRun: true,
    revision: 4,
    results: [
      { target: 'node-aaaaaa1', ok: true, changed: true },
      { target: 'node-cccccc3', ok: true, changed: false },
    ],
  })
})

it('reports a failed target, keeps the others and exits 1', async () => {
  const f = fixture(['node-aaaaaa1'])
  expect(
    await run(
      ['node', 'update', '--node', 'node-aaaaaa1', '--node', 'node-bbbbbb2', '--width', '300'],
      f.io,
    ),
  ).toBe(1)
  expect(JSON.parse(f.out())).toMatchObject({
    changed: 1,
    failed: 1,
    results: [
      {
        target: 'node-aaaaaa1',
        ok: false,
        changed: false,
        error: { code: 'layout.would_overlap' },
      },
      { target: 'node-bbbbbb2', ok: true, changed: true },
    ],
  })
})

it('reports a node kind that cannot be updated as a failed row', async () => {
  const f = fixture()
  expect(
    await run(
      ['node', 'update', '--node', 'node-aaaaaa1', '--node', 'node-dddddd4', '--color', 'red'],
      f.io,
    ),
  ).toBe(1)
  expect(JSON.parse(f.out()).results[1]).toMatchObject({
    target: 'node-dddddd4',
    ok: false,
    error: { code: 'node.unsupported_operation' },
  })
  expect(f.sent('node.update')).toHaveLength(1)
})

it.each([
  [['--node', 'node-aaaaaa1', '--node', 'node-bbbbbb2', '--title', 'Review'], '--title'],
  [['--node', 'node-aaaaaa1', '--node', 'node-bbbbbb2', '--x', '10', '--y', '10'], '--x, --y'],
  [['--kind', 'task', '--all', '--status', 'done'], '--status'],
  [['--node', 'node-aaaaaa1', '--node', 'node-bbbbbb2'], 'Nothing to update'],
  [['--state', 'todo', '--all', '--color', 'red'], 'Choose what to update'],
])('refuses %j before writing', async (args, message) => {
  const f = fixture()
  expect(await run(['node', 'update', ...args], f.io)).toBe(2)
  const error = f.error()
  expect(`${error.message} ${error.hint ?? ''}`).toContain(message)
  expect(f.sent('node.update')).toEqual([])
})

it('a filter without --all answers with the same command as a dry run', async () => {
  const f = fixture()
  expect(
    await run(['node', 'update', '--kind', 'task', '--state', 'todo', '--color', 'red'], f.io),
  ).toBe(2)
  expect(f.error().next).toEqual([
    'opencove node update --kind task --state todo --color red --all --dry-run',
  ])
  expect(f.sent('node.list')).toEqual([])
})

it('keeps the single-node result shape for one --node', async () => {
  const f = fixture()
  expect(await run(['node', 'update', '--node', 'node-aaaaaa1', '--title', 'Review'], f.io)).toBe(0)
  const out = JSON.parse(f.out())
  expect(out).toMatchObject({ changed: true, node: { id: 'node-aaaaaa1' } })
  expect(out.results).toBeUndefined()
})
