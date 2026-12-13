// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { CONTROL_SURFACE_OPERATIONS } from '../../../src/shared/contracts/controlSurface/operations'
import { identityFixture, node, project, space } from './cliIdentity.helpers'

const other = { id: 'space-999999', name: 'Review', directoryPath: '/repo/review', nodes: [] }

function fixture() {
  const f = identityFixture(false)
  f.values['space.list'] = { projectId: project.id, spaces: [space, other] }
  f.values['node.move'] = {
    changed: true,
    dryRun: false,
    revision: 4,
    projectId: project.id,
    spaceId: other.id,
    nodes: [],
    warnings: [],
  }
  const sent = (id: string) => f.requests.filter(request => request.id === id).map(r => r.payload)
  return { ...f, sent }
}

it.each([
  [['--to', other.id], { to: { kind: 'space', spaceId: other.id } }],
  [['--to', 'Review'], { to: { kind: 'space', spaceId: other.id } }],
  [
    ['--root-canvas', '--x', '10', '--y', '-20', '--allow-overlap', '--dry-run'],
    {
      to: { kind: 'root' },
      placement: { kind: 'at', x: 10, y: -20 },
      allowOverlap: true,
      dryRun: true,
    },
  ],
  [['--near', node.id], { placement: { kind: 'near', nodeId: node.id } }],
])('node move %j sends one node.move request', async (args, payload) => {
  const f = fixture()
  expect(await run(['node', 'move', '--node', node.id, ...args], f.io)).toBe(0)
  expect(f.sent('node.move')).toEqual([{ nodeIds: [node.id], ...payload }])
  expect(JSON.parse(f.out())).toMatchObject({ changed: true, revision: 4 })
})

it('repeats --node for a group', async () => {
  const f = fixture()
  f.values['node.list'] = { nodes: [node, { ...node, id: 'node-777777', title: 'Notes' }] }
  expect(
    await run(['node', 'move', '--node', node.id, '--node', 'Notes', '--to', other.id], f.io),
  ).toBe(0)
  expect(f.sent('node.move')[0].nodeIds).toEqual([node.id, 'node-777777'])
})

it.each([
  [['--to', other.id, '--x', '1'], 'Use --x and --y together.'],
  [[], 'Missing destination'],
  [['--to', other.id, '--root-canvas'], 'Cannot use'],
  [['--near', node.id, '--x', '1', '--y', '2'], 'Use either --near or --x/--y'],
])('refuses %j before connecting', async (args, message) => {
  const f = fixture()
  expect(await run(['node', 'move', '--node', node.id, ...args], f.io)).toBe(2)
  expect(f.error().message).toContain(message)
  expect(f.sent('node.move')).toEqual([])
})

it('fails with exit 5 before any mutation on a Worker without node.move', async () => {
  const f = fixture()
  f.values['system.operations'] = {
    operations: CONTROL_SURFACE_OPERATIONS.filter(({ id }) => id !== 'node.move').map(({ id }) => ({
      id,
    })),
  }
  expect(await run(['node', 'move', '--node', node.id, '--to', other.id], f.io)).toBe(5)
  expect(f.sent('node.move')).toEqual([])
})

it('reads the kind for a kind-agnostic update and sends the kind-specific payload', async () => {
  const f = fixture()
  f.values['node.get'] = { node: { ...node, kind: 'note' } }
  f.values['node.update'] = {
    revision: 3,
    node: { ...node, kind: 'note', frame: { x: 5, y: 0, width: 300, height: 200 } },
  }
  expect(
    await run(
      ['node', 'update', '--node', node.id, '--title', 'Review', '--x', '5', '--color', 'auto'],
      f.io,
    ),
  ).toBe(0)
  expect(f.sent('node.update')).toEqual([
    {
      kind: 'note',
      nodeId: node.id,
      title: 'Review',
      frame: { x: 5 },
      labelColorOverride: null,
      data: {},
    },
  ])
})

it.each([
  [['--pinned'], true],
  [['--pinned', 'true'], true],
  [['--no-pinned'], false],
  [['--pinned', 'false'], false],
])('a kind-agnostic update %j pins or unpins a website', async (args, pinned) => {
  const f = fixture()
  const website = { ...node, kind: 'website', frame: { x: 0, y: 0, width: 300, height: 200 } }
  f.values['node.get'] = { node: website }
  f.values['node.update'] = { revision: 3, node: website }
  expect(await run(['node', 'update', '--node', node.id, ...args], f.io)).toBe(0)
  expect(f.sent('node.update')).toEqual([expect.objectContaining({ data: { pinned } })])
})

it('refuses options of another kind, naming the ones that apply', async () => {
  const f = fixture()
  f.values['node.get'] = { node: { ...node, kind: 'note' } }
  expect(await run(['node', 'update', '--node', node.id, '--url', 'example.com'], f.io)).toBe(2)
  expect(f.error()).toMatchObject({
    code: 'cli.usage',
    message: expect.stringContaining('--url does not apply to a note node'),
    hint: expect.stringContaining('--text'),
  })
  expect(f.sent('node.update')).toEqual([])
})

it('keeps the kind-specific form and maps geometry and color options', async () => {
  const f = fixture()
  f.values['node.update'] = {
    revision: 3,
    node: { ...node, kind: 'note', frame: { x: 5, y: 0, width: 300, height: 200 } },
  }
  expect(
    await run(
      [
        'node',
        'update',
        'note',
        '--node',
        node.id,
        '--x',
        '-860',
        '--y',
        '-360',
        '--color',
        'green',
        '--allow-overlap',
      ],
      f.io,
    ),
  ).toBe(0)
  expect(f.sent('node.update')[0]).toMatchObject({
    kind: 'note',
    frame: { x: -860, y: -360 },
    labelColorOverride: 'green',
    allowOverlap: true,
  })
})

it.each([
  ['node', 'update', 'note'],
  ['node', 'update'],
  ['node', 'create', 'note', '--space', 'space-123456'],
])('%j refuses --frame together with --x', async (...words) => {
  const f = fixture()
  f.values['node.get'] = { node: { ...node, kind: 'note' } }
  const target = words[1] === 'update' ? ['--node', node.id] : []
  expect(await run([...words, ...target, '--frame', '{"x":1}', '--x', '2'], f.io)).toBe(2)
  expect(f.error().message).toContain('Use either --frame or --x, not both.')
})

it('shows Worker-suggested next commands for a refused layout', async () => {
  const f = fixture()
  const fetch = f.io.fetch!
  f.io.fetch = async (url, init) => {
    if (JSON.parse(String(init?.body)).id === 'node.update') {
      return new Response(
        JSON.stringify({
          ok: false,
          error: {
            code: 'layout.would_overlap',
            debugMessage:
              'These coordinates would make Space "Main" overlap its sibling Space "Review".',
            details: { next: [`opencove node move --node ${node.id} --to ${other.id}`] },
          },
        }),
      )
    }
    return fetch(url, init)
  }
  expect(
    await run(['node', 'update', 'note', '--node', node.id, '--x', '5000', '--y', '5000'], f.io),
  ).toBe(1)
  expect(f.error()).toMatchObject({
    code: 'layout.would_overlap',
    next: [`opencove node move --node ${node.id} --to ${other.id}`],
  })
})

it('says where a node outside the selected Space is and offers the command there', async () => {
  const f = fixture()
  expect(await run(['node', 'get', '--node', node.id, '--space', other.id], f.io)).toBe(1)
  expect(f.error()).toMatchObject({
    code: 'node.not_found',
    message: expect.stringContaining(`It is in Space "${space.name}"`),
    next: [
      `opencove node get --node ${node.id} --space ${space.id}`,
      `opencove node list --space ${other.id}`,
    ],
  })
  expect(f.error().hint).not.toContain('opencove ')
})

it('refuses --frame with --x before connecting to a Worker', async () => {
  const f = fixture()
  expect(await run(['node', 'update', '--node', node.id, '--frame', '{}', '--x', '1'], f.io)).toBe(
    2,
  )
  expect(f.error()).toMatchObject({ code: 'cli.usage' })
  expect(f.requests).toEqual([])
})

it('prints the Worker changed flag of a kind-agnostic update', async () => {
  const f = fixture()
  f.values['node.get'] = { node: { ...node, kind: 'note' } }
  f.values['node.update'] = { changed: false, revision: 3, node: { ...node, kind: 'note' } }
  expect(await run(['node', 'update', '--node', node.id, '--title', 'Same'], f.io)).toBe(0)
  expect(JSON.parse(f.out())).toMatchObject({ changed: false, revision: 3 })
})

it.each([['--space']])('explains that %s is lookup scope, not the destination', async flag => {
  const f = fixture()
  expect(await run(['node', 'move', '--node', 'Shell', flag, 'Review'], f.io)).toBe(2)
  expect(f.error()).toMatchObject({
    code: 'cli.usage',
    message: expect.stringContaining(
      '--space only narrows where the node is looked up; to move it there use --to',
    ),
    next: ['opencove node move --node Shell --to Review --dry-run'],
  })
  expect(f.sent('node.move')).toEqual([])
})
