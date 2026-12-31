// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, who, project } from './cliIdentity.helpers'

const spaceId = who.spaceId
const frame = { x: 0, y: 0, width: 200, height: 100 }
const board = { id: 'board-1', kind: 'hologram', title: 'Board', spaceId }
const map = { id: 'map-1', kind: 'atlas', title: 'Map\u001b[31m', spaceId: null }
const listed = {
  id: 'note-1',
  kind: 'note',
  title: 'Plan',
  projectId: who.projectId,
  spaceId: null,
  frame,
  data: { kind: 'note', preview: 'x', chars: 1 },
}

function fixture(unlistedNodes: unknown[] | undefined) {
  const f = identityFixture()
  f.values['project.list'] = { projects: [project] }
  f.values['agent.list'] = { agents: [] }
  f.values['space.list'] = {
    projectId: who.projectId,
    spaces: [
      {
        id: spaceId,
        name: 'Work',
        directoryPath: '/work',
        parentSpaceId: null,
        sortOrder: 0,
        nodeIds: ['board-1'],
        rect: { ...frame },
      },
    ],
  }
  f.values['node.list'] = {
    projectId: who.projectId,
    spaceId: null,
    nodes: [listed],
    ...(unlistedNodes ? { unlistedNodes } : {}),
  }
  return f
}
const list = ['node', 'list', '--project', who.projectId, '--fields', 'id']
const notices = (text: string) => text.split('\n').filter(line => line.startsWith('Notice: '))

it('node list keeps the windows it leaves out in the result and says so in one line', async () => {
  const f = fixture([board, map])
  expect(await run([...list], f.io), f.err()).toBe(0)
  expect(JSON.parse(f.out())).toMatchObject({
    nodes: [{ id: 'note-1' }],
    unlistedNodes: [board, map],
  })
  expect(notices(f.err())).toEqual([
    'Notice: 2 windows are not listed, because this version of OpenCove does not know their kind: "Board" (hologram), "Map\\u001b[31m" (atlas). Update OpenCove to work with them.',
  ])
})

it('counts what it does not name, and the display cap leaves the windows alone', async () => {
  const many = Array.from({ length: 5 }, (_, i) => ({ ...board, id: `b${i}`, title: `B${i}` }))
  const f = fixture(many)
  expect(await run([...list, '--limit', '1'], f.io), f.err()).toBe(0)
  expect(JSON.parse(f.out()).unlistedNodes).toHaveLength(5)
  expect(f.err()).toContain('"B0" (hologram), "B1" (hologram), "B2" (hologram) and 2 more.')
})

it('a run that fails later prints its error alone, so that stderr stays one JSON answer', async () => {
  const f = fixture([board])
  Object.assign(f.values['node.list'] as object, { spaceId })
  const answer = f.fetch.getMockImplementation()!
  // The caller's own Space is named after its windows were read.
  f.fetch.mockImplementation(async (url, init) =>
    JSON.parse(String(init?.body)).id === 'space.get'
      ? new Response(JSON.stringify({ ok: false, error: { code: 'common.unexpected' } }))
      : answer(url, init),
  )
  expect(await run(['node', 'list'], f.io)).toBe(1)
  expect(f.requests.map(({ id }) => id)).toContain('node.list')
  expect(JSON.parse(f.err()).error.code).toBe('common.unexpected')
})

it('--root-canvas and --title keep only the windows they would have kept', async () => {
  const root = fixture([board, map])
  expect(await run([...list, '--root-canvas'], root.io), root.err()).toBe(0)
  expect(JSON.parse(root.out()).unlistedNodes).toEqual([map])
  const titled = fixture([board, map])
  expect(await run([...list, '--title', 'plan'], titled.io), titled.err()).toBe(0)
  expect(JSON.parse(titled.out())).not.toHaveProperty('unlistedNodes')
  expect(notices(titled.err())).toEqual([])
})

it('tree names them and never calls a Space with only such a window empty', async () => {
  const f = fixture([board])
  expect(await run(['tree', '--project', who.projectId], f.io), f.err()).toBe(0)
  expect(f.out()).toContain('└─ (1 window not listed)')
  expect(f.out()).not.toContain('(empty)')
  expect(notices(f.err())).toHaveLength(1)

  const json = fixture([board, map])
  const args = ['tree', '--project', who.projectId, '-o', 'json']
  expect(await run([...args, '--space', spaceId], json.io), json.err()).toBe(0)
  expect(JSON.parse(json.out()).unlistedNodes).toEqual([board])
})

it('changes nothing when every window is known, as on an older Worker', async () => {
  const f = fixture(undefined)
  expect(await run([...list], f.io), f.err()).toBe(0)
  expect(JSON.parse(f.out())).not.toHaveProperty('unlistedNodes')
  const tree = fixture(undefined)
  expect(await run(['tree', '--project', who.projectId, '-o', 'json'], tree.io)).toBe(0)
  expect(JSON.parse(tree.out())).not.toHaveProperty('unlistedNodes')
  expect(f.err() + tree.err()).not.toContain('Notice: ')
})
