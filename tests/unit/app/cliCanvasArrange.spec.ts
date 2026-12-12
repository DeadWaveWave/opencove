// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, project, space } from './cliIdentity.helpers'

const value = {
  changed: true,
  revision: 8,
  projectId: project.id,
  spaceId: null,
  dryRun: false,
  moved: { nodes: 1, spaces: 0 },
  nodes: [
    {
      id: 'node-123456',
      kind: 'note',
      title: 'Progress',
      changed: true,
      from: { x: 13, y: 7, width: 300, height: 200 },
      to: { x: 0, y: 0, width: 240, height: 160 },
    },
  ],
  spaces: [],
  warnings: [],
}

function fixture(inside = true) {
  const f = identityFixture(inside)
  f.values['canvas.arrange'] = value
  return f
}

it('arranges the caller’s own project canvas by default', async () => {
  const f = fixture()
  expect(await run(['canvas', 'arrange'], f.io)).toBe(0)
  expect(f.requests.find(r => r.id === 'canvas.arrange')?.payload).toEqual({
    projectId: project.id,
  })
  expect(JSON.parse(f.out())).toEqual(value)
})

it.each(['Main', 'space-', '@self', space.id])(
  'arranges one space selected by %s, sending only the space',
  async selector => {
    const f = fixture()
    expect(await run(['canvas', 'arrange', '--space', selector, '--dry-run'], f.io)).toBe(0)
    expect(f.requests.find(r => r.id === 'canvas.arrange')?.payload).toEqual({
      spaceId: space.id,
      dryRun: true,
    })
  },
)

it('arranges an explicit project from outside OpenCove and projects fields', async () => {
  const f = fixture(false)
  expect(
    await run(['canvas', 'arrange', '--project', 'Project', '--fields', 'changed,nodes'], f.io),
  ).toBe(0)
  expect(f.requests.find(r => r.id === 'canvas.arrange')?.payload).toEqual({
    projectId: project.id,
  })
  expect(JSON.parse(f.out())).toEqual({ changed: true, nodes: value.nodes })
})

it('needs a target outside OpenCove and sends nothing without one', async () => {
  const f = fixture(false)
  expect(await run(['canvas', 'arrange'], f.io)).toBe(2)
  expect(f.requests.some(r => r.id === 'canvas.arrange')).toBe(false)
  expect(f.error()).toMatchObject({
    code: 'cli.usage',
    message: 'Supply --project or --space to choose what to arrange. Nothing was changed.',
  })
})

it('fails with exit 5 before any mutation when the Worker lacks canvas.arrange', async () => {
  const f = fixture()
  f.values['system.operations'] = { operations: [{ id: 'system.whoami' }] }
  expect(await run(['canvas', 'arrange'], f.io)).toBe(5)
  expect(f.requests.some(r => r.id === 'canvas.arrange')).toBe(false)
})

function overlapFixture(overlaps: unknown[], dryRun = false) {
  const f = fixture()
  f.values['canvas.arrange'] = { ...value, dryRun, warnings: ['space_covers_node'], overlaps }
  const err: string[] = []
  f.io.stderr = { write: s => void err.push(s) }
  return { f, err }
}

it('says on stderr what a grown Space now overlaps and which arrange separates them', async () => {
  const { f, err } = overlapFixture([
    {
      spaceId: 'space-later',
      spaceName: 'Later',
      parentSpaceId: null,
      with: { kind: 'node', id: 'node-1', name: 'Sources', nodeKind: 'note' },
    },
  ])
  expect(await run(['canvas', 'arrange'], f.io)).toBe(0)
  expect(err.join('')).toBe(
    'Space "Later" now overlaps note "Sources"; "opencove canvas arrange" (the whole canvas) separates them.\n',
  )
  expect(JSON.parse(f.out())).not.toHaveProperty('next')
})

it('names the parent Space arrange for an overlap inside it, and counts the rest', async () => {
  const pair = {
    spaceId: 'space-later',
    spaceName: 'Later',
    parentSpaceId: 'space-research',
    with: { kind: 'space', id: 'space-other', name: 'Other' },
  }
  const { f, err } = overlapFixture([pair, pair], true)
  expect(await run(['canvas', 'arrange', '--dry-run'], f.io)).toBe(0)
  expect(err.join('')).toBe(
    'Space "Later" would overlap Space "Other" (and 1 more); "opencove canvas arrange --space space-research" separates them.\n',
  )
})
