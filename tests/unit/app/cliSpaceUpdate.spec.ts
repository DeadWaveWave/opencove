// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, project, space } from './cliIdentity.helpers'

const value = {
  id: space.id,
  name: 'Review',
  projectId: project.id,
  parentSpaceId: null,
  directoryPath: '/repo',
  rect: { x: 10, y: 20, width: 420, height: 300 },
}
function fixture() {
  const f = identityFixture()
  f.values['space.update'] = value
  return f
}
it.each(['Main', 'space-', '@self', space.id])(
  'resolves Space selector %s and renames',
  async selector => {
    const f = fixture()
    expect(await run(['space', 'update', '--space', selector, '--name', 'Review'], f.io)).toBe(0)
    expect(f.requests.find(r => r.id === 'space.update')?.payload).toEqual({
      spaceId: space.id,
      name: 'Review',
    })
    expect(JSON.parse(f.out())).toEqual(value)
  },
)
it('projects declared boundary fields and reports adjustments without member movement', async () => {
  const f = fixture()
  const errors: string[] = []
  f.io.stderr.write = text => {
    errors.push(text)
  }
  f.values['space.update'] = {
    ...value,
    appliedFrame: value.rect,
    frameAdjusted: true,
  }
  expect(
    await run(
      [
        'space',
        'update',
        '--space',
        '@self',
        '--frame',
        '{"width":1}',
        '--fields',
        'id,appliedFrame.width,frameAdjusted',
      ],
      f.io,
    ),
  ).toBe(0)
  expect(f.requests.find(r => r.id === 'space.update')?.payload).toEqual({
    spaceId: space.id,
    frame: { width: 1 },
  })
  expect(JSON.parse(f.out())).toEqual({
    id: space.id,
    appliedFrame: { width: 420 },
    frameAdjusted: true,
  })
  expect(errors.join('')).toContain('Notice: space frame adjusted; applied frame:')
})
it('offers no movedNodeIds field: a boundary update moves nothing', async () => {
  const f = fixture()
  const args = ['space', 'update', '--space', '@self', '--name', 'Review']
  expect(await run([...args, '--fields', 'id,movedNodeIds'], f.io)).toBe(2)
  expect(f.requests.some(r => r.id === 'space.update')).toBe(false)
})
it.each([
  ['--space', '@self'],
  ['--name', 'Review'],
  ['--space', '@self', '--name', ' '],
  ...['{}', '[]', '{"width":0}', '{"x":"5"}', '{"x":null}', '{"x":1,"other":2}'].map(frame => [
    '--space',
    '@self',
    '--frame',
    frame,
  ]),
])('rejects invalid input before connecting: %j', async args => {
  const f = fixture()
  expect(await run(['space', 'update', ...args], f.io)).toBe(2)
  expect(f.fetch).not.toHaveBeenCalled()
})
it('does not retry a CAS conflict or print success', async () => {
  const f = fixture()
  const fetch = f.fetch.getMockImplementation()!
  f.fetch.mockImplementation((url, init) =>
    JSON.parse(String(init?.body)).id === 'space.update'
      ? Promise.resolve(
          new Response(
            JSON.stringify({
              ok: false,
              error: {
                code: 'persistence.invalid_state',
                debugMessage: 'The canvas changed. Read the Space again before updating it.',
              },
            }),
          ),
        )
      : fetch(url, init),
  )
  expect(await run(['space', 'update', '--space', '@self', '--name', 'New'], f.io)).toBe(1)
  expect(f.out()).toBe('')
  expect(
    f.fetch.mock.calls.filter(([, init]) => JSON.parse(String(init?.body)).id === 'space.update'),
  ).toHaveLength(1)
})

it('explains fixed members, frame adjustments and moving contents with space move', async () => {
  const f = fixture()
  expect(await run(['space', 'update', '--help'], f.io)).toBe(0)
  expect(f.out()).toContain('without moving any member node or child space')
  expect(f.out()).toContain('requested x and y may also be adjusted')
  expect(f.out()).toContain('To move a space together with its contents, use opencove space move')
  expect(f.fetch).not.toHaveBeenCalled()
})

it('takes geometry the way node update does, with --allow-overlap and --dry-run', async () => {
  const f = fixture()
  expect(
    await run(
      [
        'space',
        'update',
        '--space',
        '@self',
        '--x',
        '100',
        '--width',
        '900',
        '--allow-overlap',
        '--dry-run',
      ],
      f.io,
    ),
  ).toBe(0)
  expect(f.requests.find(r => r.id === 'space.update')?.payload).toEqual({
    spaceId: space.id,
    frame: { x: 100, width: 900 },
    allowOverlap: true,
    dryRun: true,
  })
})

it('grows every side by --grow', async () => {
  const f = fixture()
  expect(await run(['space', 'update', '--space', '@self', '--grow', '40'], f.io)).toBe(0)
  expect(f.requests.find(r => r.id === 'space.update')?.payload).toEqual({
    spaceId: space.id,
    grow: 40,
  })
})

it.each([
  ['--grow', '40', '--width', '5'],
  ['--grow', '0'],
  ['--frame', '{"x":1}', '--x', '1'],
])('rejects conflicting geometry before connecting: %j', async (...args) => {
  const f = fixture()
  expect(await run(['space', 'update', '--space', '@self', ...args], f.io)).toBe(2)
  expect(f.requests.find(r => r.id === 'space.update')).toBeUndefined()
})

it('says that a space grows by itself when nodes are added', async () => {
  const f = fixture()
  expect(await run(['space', 'update', '--help'], f.io)).toBe(0)
  expect(f.out()).toContain('grows by itself')
})

it('a dry run words its notices as what would happen', async () => {
  const f = fixture()
  const errors: string[] = []
  f.io.stderr.write = text => {
    errors.push(text)
  }
  f.values['space.update'] = {
    ...value,
    dryRun: true,
    appliedFrame: value.rect,
    frameAdjusted: true,
    grown: { left: 76, top: 40, right: 40, bottom: 40 },
    limitedBy: [
      {
        side: 'left',
        wanted: 100,
        got: 76,
        by: { kind: 'space', id: 'space-main', name: 'Main', distance: 100 },
      },
    ],
  }
  expect(
    await run(['space', 'update', '--space', '@self', '--width', '1', '--dry-run'], f.io),
  ).toBe(0)
  expect(errors.join('')).toBe(
    `Notice: the space frame would be adjusted to ${JSON.stringify(value.rect)}.\n` +
      'Dry run: would grow top 40, right 40, bottom 40; left 76 of 100 (Space "Main" is 100 away). Nothing was changed.\n',
  )
})

it('words a grow by what happened on each side, and says nothing for a full grow', async () => {
  const notices = async (result: object) => {
    const f = fixture()
    const errors: string[] = []
    f.io.stderr.write = text => {
      errors.push(text)
    }
    f.values['space.update'] = { ...value, changed: true, dryRun: false, ...result }
    expect(await run(['space', 'update', '--space', '@self', '--grow', '300'], f.io)).toBe(0)
    return errors.join('')
  }
  const full = { left: 300, top: 300, right: 300, bottom: 300 }
  expect(await notices({ grown: full, limitedBy: [] })).toBe('')
  // A full grow that grew an ancestor along names it.
  const mainRect = { x: 0, y: 0, width: 1000, height: 800 }
  expect(
    await notices({
      grown: full,
      limitedBy: [],
      ancestorsGrown: [
        { id: 'space-p', name: 'Main', from: mainRect, to: { ...mainRect, x: -300, width: 1600 } },
      ],
    }),
  ).toBe('Notice: grew left 300, top 300, right 300, bottom 300; Space "Main" grew along.\n')
  const main = { kind: 'space', id: 'space-main', name: 'Main', distance: 12 }
  expect(
    await notices({
      grown: { left: 0, top: 120, right: 300, bottom: 300 },
      limitedBy: [
        { side: 'left', wanted: 300, got: 0, by: main },
        {
          side: 'top',
          wanted: 300,
          got: 120,
          by: { kind: 'parent', id: 'space-p', name: 'Research', by: { ...main, distance: 144 } },
        },
      ],
    }),
  ).toBe(
    'Notice: grew right 300, bottom 300; left 0 of 300 (Space "Main" is 12 away), ' +
      'top 120 of 300 (parent "Research" cannot grow: Space "Main" is 144 away).\n',
  )
  expect(
    await notices({
      changed: false,
      grown: { left: 0, top: 0, right: 0, bottom: 0 },
      limitedBy: (['left', 'top', 'right', 'bottom'] as const).map(side => ({
        side,
        wanted: 300,
        got: 0,
        by: { kind: 'node', id: 'node-1', name: 'Ideas', distance: 10 },
      })),
    }),
  ).toBe(
    'Notice: --grow found no room: left 0 of 300 (node "Ideas" is 10 away), top 0 of 300 (node "Ideas" is 10 away), ' +
      'right 0 of 300 (node "Ideas" is 10 away), bottom 0 of 300 (node "Ideas" is 10 away). Nothing was changed.\n',
  )
})
