// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, node, project, space } from './cliIdentity.helpers'

const rect = { x: 10, y: 20, width: 420, height: 300 }
const createdSpace = {
  id: 'created-space',
  name: 'Review',
  directoryPath: '/repo',
  parentSpaceId: null,
  rect,
}
function fixture(inside = true) {
  const f = identityFixture(inside)
  f.values['space.create'] = {
    projectId: project.id,
    spaceId: createdSpace.id,
    space: createdSpace,
  }
  f.values['space.createChild'] = {
    projectId: project.id,
    childSpace: { ...createdSpace, parentSpaceId: space.id },
    movedNodeIds: [node.id],
  }
  return f
}

it.each([space.id, null])(
  'creates a top-level Space from the current node project (%s)',
  async spaceId => {
    const f = fixture()
    f.values['node.get'] = { node: { ...node, projectId: 'current-project', spaceId } }
    f.values['space.create'] = { projectId: 'current-project', space: createdSpace }
    expect(await run(['space', 'create', '--name', 'Review'], f.io)).toBe(0)
    expect(f.requests.find(r => r.id === 'space.create')?.payload).toEqual({
      projectId: 'current-project',
      name: 'Review',
    })
    expect(JSON.parse(f.out())).not.toHaveProperty('boundary')
    expect(JSON.parse(f.out())).toEqual({
      changed: true,
      ...createdSpace,
      projectId: 'current-project',
      movedNodeIds: [],
      warnings: [],
    })
  },
)

it('uses grant identity when the caller node environment is absent', async () => {
  const f = fixture()
  delete f.io.env.OPENCOVE_NODE_ID
  expect(await run(['space', 'create', '--name', 'Review'], f.io)).toBe(0)
  expect(f.requests.map(r => r.id)).toEqual(['system.whoami', 'node.get', 'space.create'])
})

it('supports a session grant without environment identity', async () => {
  const f = fixture(false)
  f.values['system.whoami'] = { kind: 'session-grant', scopeTier: 'interact', nodeId: node.id }
  expect(await run(['space', 'create', '--name', 'Review'], f.io)).toBe(0)
  expect(f.requests.find(r => r.id === 'space.create')?.payload.projectId).toBe(project.id)
})

it('requires --project for a caller without a terminal identity', async () => {
  const f = fixture(false)
  expect(await run(['space', 'create', '--name', 'Review'], f.io)).toBe(2)
  expect(f.error().message).toContain('--project')
  expect(f.requests.some(r => r.id === 'space.create')).toBe(false)
})

it.each([undefined, ''])(
  'requires --project for a bearer with a terminal marker but node ID %j',
  async nodeId => {
    const f = fixture(false)
    f.io.env.OPENCOVE_ENV = '1'
    f.io.env.OPENCOVE_NODE_ID = nodeId
    expect(await run(['space', 'create', '--name', 'Review'], f.io)).toBe(2)
    expect(f.error()).toMatchObject({
      code: 'cli.usage',
      message:
        'Creating a top-level space requires --project <selector> outside an OpenCove terminal',
    })
    expect(f.requests.map(r => r.id)).toEqual(['system.whoami'])
    expect(f.out()).toBe('')
  },
)

it.each([{}, { OPENCOVE_PROJECT_ID: 'stale-project' }, { OPENCOVE_ENV: '1' }])(
  'requires --project before offline profile discovery without identity: %j',
  async env => {
    const f = fixture(false)
    f.io.env = env
    f.io.defaultProfiles = vi.fn(() => ({ primary: '/isolated/missing-profile', others: [] }))
    expect(await run(['space', 'create', '--name', 'Review'], f.io)).toBe(2)
    expect(f.error()).toMatchObject({
      code: 'cli.usage',
      message: expect.stringContaining('--project'),
    })
    expect(f.out()).toBe('')
    expect(f.io.defaultProfiles).not.toHaveBeenCalled()
    expect(f.io.readTextFile).not.toHaveBeenCalled()
    expect(f.fetch).not.toHaveBeenCalled()
  },
)

it('resolves a token-only grant with an explicit token and no project identity', async () => {
  const f = fixture(false)
  delete f.io.env.OPENCOVE_CONTROL_TOKEN
  f.values['system.whoami'] = { kind: 'session-grant', scopeTier: 'interact', nodeId: node.id }
  expect(await run(['space', 'create', '--name', 'Review', '--token', 'session-token'], f.io)).toBe(
    0,
  )
  expect(f.requests.map(r => r.id)).toEqual(['system.whoami', 'node.get', 'space.create'])
})

it('gives --in guidance for a root-canvas terminal without a parent Space', async () => {
  const f = fixture()
  delete f.io.env.OPENCOVE_SPACE_ID
  f.values['system.whoami'] = {
    kind: 'session-grant',
    scopeTier: 'interact',
    nodeId: node.id,
    projectId: project.id,
    spaceId: null,
  }
  expect(await run(['space', 'create', '--name', 'Review', '--in', '@self'], f.io)).toBe(2)
  expect(f.error().message).toBe('This OpenCove terminal does not belong to a space.')
  expect(f.error().hint).toContain('--in <space selector>')
  expect(f.error().hint).toContain('omit --in')
  expect(f.error().hint).not.toContain('--space')
  expect(f.out()).toBe('')
  expect(f.requests.some(r => r.id === 'space.createChild')).toBe(false)
})

it('does not accept a mismatched caller node as a default project', async () => {
  const f = fixture()
  f.values['node.get'] = { node: { ...node, id: 'wrong' } }
  expect(await run(['space', 'create', '--name', 'Review'], f.io)).toBe(1)
  expect(f.error().code).toBe('node.not_found')
  expect(f.requests.some(r => r.id === 'space.create')).toBe(false)
})

it('resolves an explicit project and passes the directory unchanged', async () => {
  const f = fixture(false)
  expect(
    await run(
      ['space', 'create', '--name', 'Review', '--project', 'Project', '--directory', '/repo/sub'],
      f.io,
    ),
  ).toBe(0)
  expect(f.requests.find(r => r.id === 'space.create')?.payload).toEqual({
    projectId: project.id,
    name: 'Review',
    directoryPath: '/repo/sub',
  })
  expect(f.requests.some(r => r.id === 'node.get')).toBe(false)
})

it.each(['Main', 'space-', '@self', space.id])(
  'resolves parent selector %s and repeatable moved nodes',
  async parent => {
    const f = fixture()
    expect(
      await run(
        [
          'space',
          'create',
          '--name',
          'Review',
          '--in',
          parent,
          '--move',
          'Shell',
          '--move',
          node.id,
        ],
        f.io,
      ),
    ).toBe(0)
    expect(f.requests.find(r => r.id === 'space.createChild')?.payload).toEqual({
      parentSpaceId: space.id,
      name: 'Review',
      initialNodeIds: [node.id],
    })
    expect(JSON.parse(f.out())).not.toHaveProperty('boundary')
    expect(JSON.parse(f.out())).toEqual({
      changed: true,
      ...createdSpace,
      projectId: project.id,
      parentSpaceId: space.id,
      movedNodeIds: [node.id],
      pushed: [],
      ancestorsGrown: [],
    })
  },
)

it('leaves child placement to the server and declares projectable fields', async () => {
  const f = fixture()
  expect(
    await run(
      ['space', 'create', '--name', 'Review', '--in', 'Main', '--fields', 'id,rect.x,movedNodeIds'],
      f.io,
    ),
  ).toBe(0)
  expect(JSON.parse(f.out())).toEqual({
    id: createdSpace.id,
    rect: { x: rect.x },
    movedNodeIds: [node.id],
  })
  expect(f.requests.find(r => r.id === 'space.createChild')?.payload).not.toHaveProperty('rect')
})

it('reports the applied child frame when the server adjusts it', async () => {
  const f = fixture()
  const stderr: string[] = []
  f.io.stderr.write = s => {
    stderr.push(s)
  }
  const frame = { ...rect, width: 900 }
  expect(
    await run(
      ['space', 'create', '--name', 'Review', '--in', 'Main', '--frame', JSON.stringify(frame)],
      f.io,
    ),
  ).toBe(0)
  expect(f.requests.find(r => r.id === 'space.createChild')?.payload.rect).toEqual(frame)
  expect(JSON.parse(f.out()).rect).toEqual(rect)
  expect(stderr.join('')).toContain('Notice: space frame adjusted; applied rect:')
})

it('words the frame notice of a child Space dry run as what would happen', async () => {
  const f = fixture()
  const stderr: string[] = []
  f.io.stderr.write = s => {
    stderr.push(s)
  }
  const frame = { ...rect, width: 900 }
  expect(
    await run(
      [
        'space',
        'create',
        '--name',
        'Review',
        '--in',
        'Main',
        '--frame',
        JSON.stringify(frame),
        '--dry-run',
      ],
      f.io,
    ),
  ).toBe(0)
  expect(stderr.join('')).toBe(
    `Notice: the space frame would be adjusted to ${JSON.stringify(rect)}.\n` +
      'Dry run: would create Space "Review". Nothing was changed.\n',
  )
})

it('rejects a node outside the selected parent before writing', async () => {
  const f = fixture()
  f.values['node.get'] = { node: { ...node, spaceId: 'another-space' } }
  expect(
    await run(['space', 'create', '--name', 'Review', '--in', 'Main', '--move', node.id], f.io),
  ).toBe(1)
  expect(f.error().code).toBe('node.not_found')
  expect(f.error().hint).toContain('--move')
  expect(f.error().hint).toContain('--in')
  expect(f.error().hint).not.toContain('Drop --space')
  expect(f.error().hint).not.toContain('across spaces')
  expect(f.requests.some(r => r.id === 'space.createChild')).toBe(false)
})

it.each([
  ['--frame', '{}'],
  ['--in', 'Main', '--allow-overlap'],
  ['--in', 'Main', '--directory', '/repo'],
  ['--in', 'Main', '--frame', '[]'],
  ['--in', 'Main', '--frame', '{"x":1}'],
  ['--in', 'Main', '--frame', '{"x":1,"y":2,"width":0,"height":3}'],
  ['--fields', 'invalid'],
  ['-o', 'table'],
])('rejects invalid options before connecting: %j', async (...extra) => {
  const f = fixture()
  expect(await run(['space', 'create', '--name', 'Review', ...extra], f.io)).toBe(2)
  expect(f.fetch).not.toHaveBeenCalled()
})

it.each([[], ['--name', '  ']])('requires a nonblank name: %j', async (...args) => {
  const f = fixture()
  expect(await run(['space', 'create', ...args], f.io)).toBe(2)
  expect(f.fetch).not.toHaveBeenCalled()
})

it('explains a server-side membership race without retrying creation', async () => {
  const f = fixture()
  const fetch = f.fetch.getMockImplementation()!
  f.fetch.mockImplementation(async (url, init) => {
    if (JSON.parse(String(init?.body)).id === 'space.createChild') {
      return new Response(
        JSON.stringify({
          ok: false,
          error: {
            code: 'common.invalid_input',
            debugMessage: 'space.createChild failed: nodes_not_in_parent',
          },
        }),
      )
    }
    return fetch(url, init)
  })
  expect(
    await run(['space', 'create', '--name', 'Review', '--in', 'Main', '--move', node.id], f.io),
  ).toBe(2)
  expect(f.error().message).toBe(
    'Every node selected with --move must belong directly to the parent space selected with --in.',
  )
  expect(f.out()).toBe('')
  expect(
    f.fetch.mock.calls.filter(
      ([, init]) => JSON.parse(String(init?.body)).id === 'space.createChild',
    ),
  ).toHaveLength(1)
})

it('preserves persistence errors without retrying or printing success', async () => {
  const f = fixture()
  const fetch = f.fetch.getMockImplementation()!
  f.fetch.mockImplementation(async (url, init) => {
    if (JSON.parse(String(init?.body)).id === 'space.createChild') {
      return new Response(
        JSON.stringify({
          ok: false,
          error: { code: 'persistence.io_failed', debugMessage: 'Unable to save the space' },
        }),
      )
    }
    return fetch(url, init)
  })
  expect(await run(['space', 'create', '--name', 'Review', '--in', '@self'], f.io)).toBe(1)
  expect(f.fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).id)).toEqual([
    'space.get',
    'space.createChild',
  ])
  expect(f.error()).toMatchObject({
    code: 'persistence.io_failed',
    message: 'Unable to save the space',
  })
  expect(f.out()).toBe('')
  expect(
    f.fetch.mock.calls.filter(
      ([, init]) => JSON.parse(String(init?.body)).id === 'space.createChild',
    ),
  ).toHaveLength(1)
})

it('scopes moved node names to an explicitly selected parent in another project', async () => {
  const foreignSpaceId = 'f0000000-0000-4000-8000-000000000001'
  const f = fixture()
  f.values['space.get'] = { projectId: 'other-project', space: { ...space, id: foreignSpaceId } }
  f.values['node.list'] = { nodes: [{ ...node, spaceId: foreignSpaceId }] }
  f.values['node.get'] = { node: { ...node, projectId: 'other-project', spaceId: foreignSpaceId } }
  expect(
    await run(
      ['space', 'create', '--name', 'Review', '--in', foreignSpaceId, '--move', 'Shell'],
      f.io,
    ),
  ).toBe(0)
  expect(f.requests.find(r => r.id === 'node.list')?.payload).toEqual({
    projectId: 'other-project',
    space: { kind: 'spaceId', spaceId: foreignSpaceId },
  })
  expect(f.requests.find(r => r.id === 'space.createChild')?.payload).toMatchObject({
    parentSpaceId: foreignSpaceId,
    initialNodeIds: [node.id],
  })
})

it('requires an unambiguous parent before any write', async () => {
  const f = fixture()
  f.values['space.list'] = { spaces: [space, { ...space, id: 'second-space' }] }
  expect(await run(['space', 'create', '--name', 'Review', '--in', 'Main'], f.io)).toBe(6)
  expect(f.error().code).toBe('cli.ambiguous')
  expect(f.requests.some(r => r.id === 'space.createChild')).toBe(false)
})

it('prevents duplicate creation when an older Worker omits result details', async () => {
  const f = fixture()
  f.values['space.create'] = { projectId: project.id, spaceId: 'created', mountId: 'mount' }
  expect(await run(['space', 'create', '--name', 'Review'], f.io)).toBe(1)
  expect(f.error().hint).toContain('Do not repeat the creation command')
  expect(f.out()).toBe('')
  expect(f.requests.filter(r => r.id === 'space.create')).toHaveLength(1)
})

it('groups root-canvas nodes into a new top-level space in one write', async () => {
  const f = fixture()
  f.values['space.create'] = {
    projectId: project.id,
    spaceId: createdSpace.id,
    space: { ...createdSpace, nodeIds: [node.id] },
    dryRun: true,
    revision: 4,
    wrappedNodeIds: [node.id],
    movedNodeIds: [],
    warnings: [],
  }
  expect(
    await run(
      ['space', 'create', '--name', 'Group', '--move', node.id, '--allow-overlap', '--dry-run'],
      f.io,
    ),
  ).toBe(0)
  expect(f.requests.find(r => r.id === 'space.create')?.payload).toEqual({
    projectId: project.id,
    name: 'Group',
    nodeIds: [node.id],
    allowOverlap: true,
    dryRun: true,
  })
  const { id: _id, ...notCreated } = createdSpace
  // A dry run creates nothing: its result carries no ID.
  expect(JSON.parse(f.out())).toEqual({
    changed: true,
    ...notCreated,
    projectId: project.id,
    movedNodeIds: [],
    wrappedNodeIds: [node.id],
    pushed: [],
    dryRun: true,
    warnings: [],
  })
})

it('prints no ID for a dry run with -q', async () => {
  const f = fixture()
  f.values['space.create'] = {
    projectId: project.id,
    space: createdSpace,
    dryRun: true,
    wrappedNodeIds: [],
    movedNodeIds: [],
    warnings: [],
  }
  expect(await run(['space', 'create', '--name', 'Group', '--dry-run', '-q'], f.io)).toBe(0)
  expect(f.out()).toBe('')
})

it('keeps the plan warnings of a plain create', async () => {
  const f = fixture()
  f.values['space.create'] = { projectId: project.id, space: createdSpace, warnings: ['x'] }
  expect(await run(['space', 'create', '--name', 'Group'], f.io)).toBe(0)
  expect(JSON.parse(f.out()).warnings).toEqual(['x'])
})

it('reports pushed bystanders of a grouping', async () => {
  const f = fixture()
  const pushed = [
    { id: 'n2', kind: 'node', title: 'Progress', from: { x: 0, y: 0 }, to: { x: 500, y: 0 } },
  ]
  f.values['space.create'] = {
    projectId: project.id,
    space: createdSpace,
    dryRun: false,
    wrappedNodeIds: [node.id],
    movedNodeIds: [],
    pushed,
    warnings: [],
  }
  expect(await run(['space', 'create', '--name', 'Group', '--move', node.id], f.io)).toBe(0)
  expect(JSON.parse(f.out())).toMatchObject({ id: createdSpace.id, pushed })
})

it('resolves --move in the caller project when --project is omitted', async () => {
  const f = fixture()
  f.values['node.get'] = { node: { ...node, spaceId: null } }
  f.values['node.list'] = { nodes: [node] }
  expect(await run(['space', 'create', '--name', 'Group', '--move', 'Shell'], f.io)).toBe(0)
  const lookups = f.requests.filter(r => r.id === 'node.list')
  expect(lookups.length).toBeGreaterThan(0)
  for (const lookup of lookups) {
    expect(lookup.payload).toMatchObject({ projectId: project.id })
  }
  expect(f.requests.find(r => r.id === 'space.create')?.payload).toMatchObject({
    projectId: project.id,
    nodeIds: [node.id],
  })
})

it('supports --dry-run for a child space with the same result shape', async () => {
  const f = fixture()
  f.values['space.createChild'] = {
    projectId: project.id,
    childSpace: { ...createdSpace, parentSpaceId: space.id },
    movedNodeIds: [],
    dryRun: true,
  }
  expect(
    await run(['space', 'create', '--name', 'Review', '--in', 'Main', '--dry-run', '-q'], f.io),
  ).toBe(0)
  expect(f.out()).toBe('')
  expect(f.requests.find(r => r.id === 'space.createChild')?.payload).toMatchObject({
    dryRun: true,
  })
  const g = fixture()
  g.values['space.createChild'] = f.values['space.createChild']
  expect(
    await run(['space', 'create', '--name', 'Review', '--in', 'Main', '--dry-run'], g.io),
  ).toBe(0)
  const { id: _id, ...notCreated } = createdSpace
  expect(JSON.parse(g.out())).toEqual({
    changed: true,
    ...notCreated,
    parentSpaceId: space.id,
    projectId: project.id,
    movedNodeIds: [],
    pushed: [],
    ancestorsGrown: [],
    dryRun: true,
    warnings: [],
  })
})
