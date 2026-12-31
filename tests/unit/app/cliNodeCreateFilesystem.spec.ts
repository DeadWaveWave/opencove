// @vitest-environment node
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { NODE_NEAR_FRAME_ERROR } from '../../../src/shared/utils/nodeNearFrame'
import { identityFixture, node, space } from './cliIdentity.helpers'

it.each([
  ['document', 'docs/README.md'],
  ['folder', 'src'],
] as const)('sends the %s path resolved against the working directory', async (kind, given) => {
  const f = identityFixture(false)
  expect(await run(['node', 'create', kind, given, '--space', space.id, '-q'], f.io)).toBe(0)
  expect(f.out()).toBe(node.id + '\n')
  const create = f.requests.find(request => request.id === 'node.create')
  expect(create?.payload).toMatchObject({
    kind,
    space: { kind: 'spaceId', spaceId: space.id },
    data: { path: join(process.cwd(), given) },
  })
})

it.each(['document', 'folder'] as const)(
  'takes the %s path as written: a trailing space is part of the name',
  async kind => {
    const f = identityFixture(false)
    const argv = ['node', 'create', kind, 'notes.md ', '--space', space.id, '-q']
    expect(await run(argv, f.io)).toBe(0)
    expect(f.requests.find(request => request.id === 'node.create')?.payload).toMatchObject({
      kind,
      data: { path: join(process.cwd(), 'notes.md ') },
    })
  },
)
it('keeps an absolute path and places the window near a node', async () => {
  const f = identityFixture(false)
  expect(
    await run(['node', 'create', 'document', '/repo/README.md', '--near', node.id], f.io),
  ).toBe(0)
  expect(f.requests.find(request => request.id === 'node.create')?.payload).toMatchObject({
    kind: 'document',
    near: { nodeId: node.id, target: 'reference-container' },
    data: { path: '/repo/README.md' },
  })
})

it('refuses a missing path before connecting', async () => {
  const f = identityFixture(false)
  expect(await run(['node', 'create', 'document', '--space', space.id], f.io)).toBe(2)
  expect(f.requests.some(request => request.id === 'node.create')).toBe(false)
})

it.each(['document', 'folder'] as const)(
  'places the %s window at explicit geometry, like the other kinds',
  async kind => {
    const f = identityFixture(false)
    const argv = ['node', 'create', kind, '/repo/src', '--space', space.id]
    const geometry = ['--x', '40', '--y', '60', '--width', '520', '--allow-overlap']
    expect(await run([...argv, ...geometry], f.io)).toBe(0)
    expect(f.requests.find(request => request.id === 'node.create')?.payload).toMatchObject({
      kind,
      frame: { x: 40, y: 60, width: 520 },
      allowOverlap: true,
    })
  },
)

it('refuses x/y with --near, as the other kinds do', async () => {
  const f = identityFixture(false)
  const argv = ['node', 'create', 'document', '/repo/README.md', '--near', node.id, '--x', '40']
  expect(await run(argv, f.io)).toBe(2)
  expect(f.error().message).toBe(NODE_NEAR_FRAME_ERROR)
  expect(f.requests.some(request => request.id === 'node.create')).toBe(false)
})
