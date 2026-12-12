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
    'Arranged the canvas: moved 1 node ("Progress").\n' +
      `Space "Later" now overlaps note "Sources"; "opencove canvas arrange --project ${project.id}" (the whole canvas) separates them.\n`,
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
    'Space "Later" would overlap Space "Other" (and 1 more); "opencove canvas arrange --space space-research" separates them.\n' +
      'Dry run: would move 1 node ("Progress"). Nothing was changed.\n',
  )
})

it('says in one stderr sentence what moved and which Space changed size, in a dry run too', async () => {
  for (const dryRun of [false, true]) {
    const f = fixture()
    const row = (name: string, from: object | null, to: object) => ({
      spaceId: `space-${name}`,
      name,
      rect: to,
      from,
      to,
    })
    f.values['canvas.arrange'] = {
      ...value,
      dryRun,
      spaces: [
        row(
          'Research',
          { x: 0, y: 0, width: 1152, height: 1132 },
          { x: 0, y: 0, width: 564, height: 532 },
        ),
        // Moved only: its size is kept, so it is not named.
        row(
          'Other',
          { x: 0, y: 0, width: 400, height: 300 },
          { x: 90, y: 0, width: 400, height: 300 },
        ),
      ],
    }
    const err: string[] = []
    f.io.stderr = { write: s => void err.push(s) }
    // -q silences stdout only: the sentence still prints.
    expect(await run(['canvas', 'arrange', '-q', ...(dryRun ? ['--dry-run'] : [])], f.io)).toBe(0)
    expect(err.join('')).toBe(
      dryRun
        ? 'Dry run: would move 1 node ("Progress") and 1 Space; Space "Research" would change 1152×1132 → 564×532. Nothing was changed.\n'
        : 'Arranged the canvas: moved 1 node ("Progress") and 1 Space; Space "Research" changed 1152×1132 → 564×532.\n',
    )
  }
})

it('names at most three windows and counts the rest', async () => {
  const f = fixture()
  const node = (title: string) => ({ ...value.nodes[0], id: `node-${title}`, title })
  f.values['canvas.arrange'] = {
    ...value,
    nodes: ['Scratch', 'Update deps', 'Docs', 'A', 'B', 'C'].map(node),
  }
  const err: string[] = []
  f.io.stderr = { write: s => void err.push(s) }
  expect(await run(['canvas', 'arrange'], f.io)).toBe(0)
  expect(err.join('')).toBe(
    'Arranged the canvas: moved 6 nodes ("Scratch", "Update deps", "Docs" and 3 more).\n',
  )
})

it.each([
  [false, 'The canvas is already arranged. Nothing was changed.\n'],
  [true, 'Dry run: the canvas is already arranged; nothing would move. Nothing was changed.\n'],
])('says when nothing moves (dry run %s)', async (dryRun, sentence) => {
  const f = fixture()
  f.values['canvas.arrange'] = {
    ...value,
    changed: false,
    dryRun,
    nodes: [],
    moved: { nodes: 0, spaces: 0 },
  }
  const err: string[] = []
  f.io.stderr = { write: s => void err.push(s) }
  expect(await run(['canvas', 'arrange', ...(dryRun ? ['--dry-run'] : [])], f.io)).toBe(0)
  expect(err.join('')).toBe(sentence)
})

it.each([
  [
    true,
    'Arranged the Space: moved 1 node ("Progress"); there was no room to grow it inside its parent, so it kept its size.\n',
  ],
  [
    false,
    'Notice: there is no room to grow the Space inside its parent and its content does not fit its size, so nothing was arranged.\n',
  ],
])('says in one sentence why a Space kept its size (changed %s)', async (changed, sentence) => {
  const f = fixture()
  f.values['canvas.arrange'] = {
    ...value,
    changed,
    spaceId: space.id,
    nodes: changed ? value.nodes : [],
    moved: { nodes: changed ? 1 : 0, spaces: 0 },
    warnings: ['space_no_room'],
  }
  const err: string[] = []
  f.io.stderr = { write: s => void err.push(s) }
  expect(await run(['canvas', 'arrange', '--space', space.id], f.io)).toBe(0)
  expect(err.join('')).toBe(sentence)
})

it.each([false, true])(
  'does not crash on a sparse result from an older Worker (dry run %s)',
  async dryRun => {
    const f = fixture()
    f.values['canvas.arrange'] = {}
    const err: string[] = []
    f.io.stderr = { write: s => void err.push(s) }
    expect(await run(['canvas', 'arrange', ...(dryRun ? ['--dry-run'] : [])], f.io)).toBe(0)
    expect(err.join('')).toBe(
      // No rows to name: the sentence falls back to the command, never to "the change shown".
      dryRun ? 'Dry run: would arrange the canvas. Nothing was changed.\n' : '',
    )
  },
)

it.each([false, true])(
  'prints one table row per node or Space that moves or changes size (dry run %s)',
  async dryRun => {
    const f = fixture()
    f.values['canvas.arrange'] = {
      ...value,
      dryRun,
      spaces: [
        {
          spaceId: 'space-research',
          name: 'Research',
          rect: { x: 0, y: 0, width: 564, height: 532 },
          from: { x: 0, y: 0, width: 1152, height: 1132 },
          to: { x: 0, y: 0, width: 564, height: 532 },
        },
      ],
    }
    f.io.stderr = { write: () => undefined }
    expect(
      await run(['canvas', 'arrange', '-o', 'table', ...(dryRun ? ['--dry-run'] : [])], f.io),
    ).toBe(0)
    expect(f.out()).toBe(
      [
        'KIND   TITLE     FROM  TO   SIZE',
        'space  Research  0,0   0,0  1152×1132 → 564×532',
        'note   Progress  13,7  0,0  300×200 → 240×160',
        '',
      ].join('\n'),
    )
  },
)

it('is named where -o table is refused', async () => {
  const f = fixture()
  expect(await run(['node', 'get', 'Main', '-o', 'table'], f.io)).toBe(2)
  expect(f.error().message).toMatch(/-o table works on: .*\bcanvas arrange\b/)
})
