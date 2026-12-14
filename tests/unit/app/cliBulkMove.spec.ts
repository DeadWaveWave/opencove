// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, project, space } from './cliIdentity.helpers'

const review = { id: 'space-999999', name: 'Review', directoryPath: '/repo/review', nodes: [] }
const frame = { x: 0, y: 0, width: 200, height: 160 }
const note = (id: string, spaceId: string | null) => ({
  id,
  projectId: project.id,
  spaceId,
  kind: 'note',
  title: `Note ${id}`,
  frame,
})

function fixture() {
  const f = identityFixture(true)
  f.values['space.list'] = { projectId: project.id, spaces: [space, review] }
  f.values['node.list'] = {
    projectId: project.id,
    spaceId: space.id,
    revision: 3,
    nodes: [note('node-aaaaaa1', space.id), note('node-bbbbbb2', space.id)],
  }
  f.values['node.move'] = {
    changed: true,
    dryRun: false,
    revision: 4,
    projectId: project.id,
    spaceId: review.id,
    nodes: [],
    spaces: [],
    warnings: [],
  }
  const sent = (id: string) => f.requests.filter(r => r.id === id).map(r => r.payload)
  return { ...f, sent }
}

it('moves every note of the caller Space in one write and reports the scope', async () => {
  const f = fixture()
  expect(await run(['node', 'move', '--kind', 'note', '--all', '--to', 'Review'], f.io)).toBe(0)
  expect(f.sent('node.list')[0]).toEqual({
    kind: 'note',
    space: { kind: 'spaceId', spaceId: space.id },
  })
  expect(f.sent('node.move')).toEqual([
    {
      nodeIds: ['node-aaaaaa1', 'node-bbbbbb2'],
      to: { kind: 'space', spaceId: review.id },
      expectedKinds: ['note'],
      expectedSpaceIds: [space.id],
    },
  ])
  expect(JSON.parse(f.out())).toMatchObject({
    changed: true,
    revision: 4,
    scope: { space: { id: space.id } },
    elsewhere: 0,
  })
})

it('a filter without --all answers with the same move as a dry run', async () => {
  const f = fixture()
  expect(await run(['node', 'move', '--kind', 'note', '--to', 'Review'], f.io)).toBe(2)
  expect(f.error().next).toEqual(['opencove node move --kind note --to Review --all --dry-run'])
  expect(f.sent('node.list')).toEqual([])
})

it('an empty match moves nothing and keeps the revision it read', async () => {
  const f = fixture()
  f.values['node.list'] = { projectId: project.id, spaceId: space.id, revision: 3, nodes: [] }
  expect(await run(['node', 'move', '--kind', 'note', '--all', '--to', 'Review'], f.io)).toBe(0)
  expect(f.sent('node.move')).toEqual([])
  expect(JSON.parse(f.out())).toMatchObject({ changed: false, revision: 3, nodes: [] })
})

it('--root-canvas stays the destination in the filter form', async () => {
  const f = fixture()
  expect(
    await run(['node', 'move', '--kind', 'note', '--all', '--root-canvas', '--dry-run'], f.io),
  ).toBe(0)
  expect(f.sent('node.list')[0]).toMatchObject({ space: { spaceId: space.id } })
  expect(f.sent('node.move')[0]).toMatchObject({ to: { kind: 'root' }, dryRun: true })
})

it('--space without a destination keeps the filter in the suggested move', async () => {
  const f = fixture()
  expect(await run(['node', 'move', '--kind', 'note', '--all', '--space', 'Review'], f.io)).toBe(2)
  expect(f.error().next).toEqual(['opencove node move --kind note --all --to Review --dry-run'])
})
