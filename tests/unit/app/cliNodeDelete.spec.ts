// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, node, project, space } from './cliIdentity.helpers'

const terminal = (id: string, state: string, title = `Terminal ${id}`) => ({
  ...node,
  id,
  title,
  terminal: { state, sessionId: null, exitCode: 0, startedAt: null, endedAt: null, command: null },
})
const terminals = [
  terminal('node-aaaaaa1', 'exited', 'Build'),
  terminal('node-bbbbbb2', 'running', 'Server'),
  terminal('node-cccccc3', 'exited', 'Lint'),
]

function fixture() {
  const f = identityFixture(false)
  f.values['node.list'] = { projectId: project.id, spaceId: null, nodes: terminals }
  f.values['node.delete'] = {
    changed: 2,
    failed: 0,
    dryRun: false,
    requiresIncludingSelf: false,
    revision: 5,
    results: [],
    warnings: [],
  }
  const sent = (id: string) => f.requests.filter(request => request.id === id).map(r => r.payload)
  return { ...f, sent }
}

it('deletes repeated --node targets in one request', async () => {
  const f = fixture()
  expect(
    await run(['node', 'delete', '--node', 'node-aaaaaa1', '--node', 'Lint', '--dry-run'], f.io),
  ).toBe(0)
  expect(f.sent('node.delete')).toEqual([
    { nodeIds: ['node-aaaaaa1', 'node-cccccc3'], dryRun: true },
  ])
  expect(JSON.parse(f.out())).toMatchObject({ dryRun: true, failed: 0, revision: 5 })
})

it('selects by --kind and --state in the chosen project before deleting', async () => {
  const f = fixture()
  expect(
    await run(
      [
        'node',
        'delete',
        '--kind',
        'terminal',
        '--state',
        'exited',
        '--project',
        project.id,
        '--all',
        '--including-self',
      ],
      f.io,
    ),
  ).toBe(0)
  expect(f.sent('node.list').at(-1)).toEqual({ kind: 'terminal', projectId: project.id })
  expect(f.sent('node.delete')).toEqual([
    {
      nodeIds: ['node-aaaaaa1', 'node-cccccc3'],
      includingSelf: true,
      expectedKinds: ['terminal'],
      // The whole project was selected: no Space is asserted.
      expectedState: 'exited',
    },
  ])
})

it('scopes a filtered delete to a Space', async () => {
  const f = fixture()
  expect(
    await run(['node', 'delete', '--kind', 'terminal', '--space', space.id, '--all'], f.io),
  ).toBe(0)
  expect(f.sent('node.list').at(-1)).toEqual({
    kind: 'terminal',
    space: { kind: 'spaceId', spaceId: space.id },
  })
  expect(f.sent('node.delete')[0].nodeIds).toHaveLength(3)
})

it('exits 1 when a target failed', async () => {
  const f = fixture()
  f.values['node.delete'] = {
    ...(f.values['node.delete'] as object),
    changed: 0,
    failed: 1,
    results: [{ target: 'node-aaaaaa1', ok: false, changed: false, error: { code: 'x' } }],
  }
  expect(await run(['node', 'delete', '--node', 'node-aaaaaa1'], f.io)).toBe(1)
})

it.each([
  [['--kind', 'terminal'], '--all'],
  [[], 'Choose what to delete'],
  [['--kind', 'terminal', '--state', 'doing', '--all'], 'Valid terminal states'],
  [['--kind', 'note', '--state', 'done', '--all'], 'no state'],
  [['--state', 'exited', '--all'], 'Choose what to delete'],
  [['--node', 'node-aaaaaa1', '--state', 'exited'], 'Cannot use'],
  [['--node', 'node-aaaaaa1', '--title', 'Build'], 'Cannot use'],
  [['--node', 'node-aaaaaa1', '--all'], 'Cannot use'],
  [['--kind', 'terminal', '--all'], 'needs a scope'],
])('refuses %j before deleting', async (args, message) => {
  const f = fixture()
  expect(await run(['node', 'delete', ...args], f.io)).toBe(2)
  const error = f.error()
  expect(`${error.message} ${error.hint ?? ''}`).toContain(message)
  expect(f.sent('node.delete')).toEqual([])
})

/** node.get answers with the named terminal, as the Worker does. */
function namedFixture() {
  const f = fixture()
  const original = f.io.fetch
  f.io.fetch = async (url, init) => {
    const request = init?.body ? JSON.parse(String(init.body)) : undefined
    const named = terminals.find(item => item.id === request?.payload?.nodeId)
    if (request?.id === 'node.get' && named) {
      await original(url, init)
      return new Response(JSON.stringify({ ok: true, value: { node: named } }))
    }
    return original(url, init)
  }
  return f
}

it('--kind with a named node deletes it when it is that kind', async () => {
  const f = namedFixture()
  expect(await run(['node', 'delete', '--node', 'Build', '--kind', 'terminal'], f.io)).toBe(0)
  expect(f.sent('node.delete')).toEqual([{ nodeId: 'node-aaaaaa1', expectedKinds: ['terminal'] }])
})

it.each([
  [
    'note',
    '"Build" is a terminal, not a note. Nothing was changed.',
    ['opencove note list --project project-123456', 'opencove node get --node node-aaaaaa1'],
  ],
  [
    'document',
    '"Build" is a terminal, not a document. Nothing was changed.',
    [
      'opencove node list --kind document --project project-123456',
      'opencove node get --node node-aaaaaa1',
    ],
  ],
])(
  '--kind %s with a named node of another kind is refused before deleting',
  async (kind, message, next) => {
    const f = namedFixture()
    for (const preview of [[], ['--dry-run']]) {
      // eslint-disable-next-line no-await-in-loop -- one run at a time shares the fixture's output
      expect(
        await run(['node', 'delete', '--node', 'Build', '--kind', kind, ...preview], f.io),
      ).toBe(1)
      const error = f.error()
      expect(error).toMatchObject({ code: 'node.unsupported_operation', message, next })
    }
    expect(f.sent('node.delete')).toEqual([])
  },
)

it('--kind with several named nodes refuses all when one is another kind', async () => {
  const f = namedFixture()
  const argv = ['node', 'delete', '--node', 'Build', '--node', 'Lint', '--kind', 'task']
  expect(await run(argv, f.io)).toBe(1)
  expect(f.error().message).toBe('"Build" is a terminal, not a task. Nothing was changed.')
  expect(f.sent('node.delete')).toEqual([])
})

it('node list --state filters before output limits and projects terminal fields', async () => {
  const f = fixture()
  expect(
    await run(
      [
        'node',
        'list',
        '--kind',
        'terminal',
        '--state',
        'exited',
        '--project',
        project.id,
        '--limit',
        '1',
        '--fields',
        'id,terminal.state',
      ],
      f.io,
    ),
  ).toBe(0)
  const out = JSON.parse(f.out())
  expect(out.nodes).toEqual([{ id: 'node-aaaaaa1', terminal: { state: 'exited' } }])
})

it('node list --state needs a kind with states', async () => {
  const f = fixture()
  expect(await run(['node', 'list', '--state', 'exited'], f.io)).toBe(2)
  expect(f.error().hint).toContain('terminal: running|exited|unknown')
})

it('keeps the single-node request and its result fields for one --node', async () => {
  const f = fixture()
  f.values['node.delete'] = {
    nodeId: 'node-aaaaaa1',
    revision: 5,
    runtimeCleanup: { attempted: true, ok: true },
  }
  expect(await run(['node', 'delete', '--node', 'node-aaaaaa1'], f.io)).toBe(0)
  expect(f.sent('node.delete')).toEqual([{ nodeId: 'node-aaaaaa1' }])
  expect(JSON.parse(f.out())).toMatchObject({
    nodeId: 'node-aaaaaa1',
    runtimeCleanup: { ok: true },
  })
})

it('answers the self refusal with the same command plus --including-self', async () => {
  const f = fixture()
  const original = f.io.fetch!
  f.io.fetch = async (url, init) =>
    JSON.parse(String(init?.body)).id === 'node.delete'
      ? new Response(
          JSON.stringify({
            ok: false,
            error: {
              code: 'common.invalid_input',
              debugMessage:
                'The selection contains your own node (node-aaaaaa1); deleting it would close you. Nothing was changed.',
              details: { reason: 'including_self_required', nodeId: 'node-aaaaaa1' },
            },
          }),
        )
      : original(url, init)
  expect(await run(['node', 'delete', '--node', 'node-aaaaaa1', '--node', 'Lint'], f.io)).toBe(2)
  expect(f.error()).toMatchObject({
    code: 'common.invalid_input',
    message: expect.stringContaining('contains your own node'),
    next: ['opencove node delete --node node-aaaaaa1 --node Lint --including-self'],
  })
})

it.each([[['--kind', 'terminal', '--kind', 'agent']], [['--kind', 'terminal,agent']]])(
  'a filter takes several kinds: %j',
  async kinds => {
    const f = fixture()
    f.values['node.list'] = {
      projectId: project.id,
      spaceId: null,
      nodes: [
        ...terminals,
        { ...node, id: 'node-agent01', kind: 'agent', title: 'Reviewer' },
        { ...node, id: 'node-task001', kind: 'task', title: 'Fix login' },
      ],
    }
    expect(
      await run(['node', 'delete', ...kinds, '--space', space.id, '--all', '--dry-run'], f.io),
    ).toBe(0)
    // One read of every kind, filtered to the kinds named.
    expect(f.sent('node.list').at(-1)).toEqual({ space: { kind: 'spaceId', spaceId: space.id } })
    expect(f.sent('node.delete')[0].nodeIds).toEqual([
      'node-aaaaaa1',
      'node-bbbbbb2',
      'node-cccccc3',
      'node-agent01',
    ])
  },
)

it.each([
  [['--kind', 'terminal,bogus', '--all'], 'bogus'],
  [['--kind', 'terminal', '--kind', 'agent', '--state', 'exited', '--all'], 'one --kind'],
  [['--kind', 'terminal,agent'], '--all'],
])('refuses the several-kind filter %j before deleting', async (args, message) => {
  const f = fixture()
  expect(await run(['node', 'delete', ...args, '--space', space.id], f.io)).toBe(2)
  const error = f.error()
  expect(`${error.message} ${error.hint ?? ''} ${(error.next ?? []).join(' ')}`).toContain(message)
  expect(f.sent('node.delete')).toEqual([])
})
