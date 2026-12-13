// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, project, space } from './cliIdentity.helpers'

/** Several-target verbs tell the truth: scope kept in `next`, committed rows kept, real exit codes. */

const frame = { x: 0, y: 0, width: 200, height: 160 }
const other = { id: 'space-other1', name: 'Archive' }
const task = (id: string, spaceId = space.id) => ({
  id,
  projectId: project.id,
  spaceId,
  kind: 'task',
  title: `Task ${id}`,
  frame,
  data: { status: 'todo' },
})
const terminal = (id: string) => ({
  id,
  projectId: project.id,
  spaceId: space.id,
  kind: 'terminal',
  title: `Terminal ${id}`,
  frame,
  data: {},
  terminal: {
    state: 'running',
    sessionId: `session-${id}`,
    exitCode: null,
    startedAt: null,
    endedAt: null,
    command: null,
  },
})

type Failure = 'unreachable' | 'forbidden' | 'timeout' | 'overlap'

/** A Worker double over `nodes`; the write to `failOn` fails the way `failure` says. */
function fixture(nodes: Array<Record<string, unknown>>, failOn?: string, failure?: Failure) {
  const f = identityFixture(true)
  const original = f.io.fetch!
  const stopped = new Set<string>()
  f.io.fetch = async (url, init) => {
    const request = JSON.parse(String(init?.body ?? '{}'))
    const payload = request.payload ?? {}
    const answer = (value: unknown) => {
      f.requests.push(request)
      return new Response(JSON.stringify({ ok: true, value }))
    }
    if (request.id === 'node.list') {
      const inSpace = (item: Record<string, unknown>) =>
        !payload.space || item.spaceId === payload.space.spaceId
      return answer({
        projectId: project.id,
        spaceId: payload.space?.spaceId ?? null,
        revision: 4,
        nodes: nodes.filter(item => (!payload.kind || item.kind === payload.kind) && inSpace(item)),
      })
    }
    const found = nodes.find(item => item.id === payload.nodeId)
    if (request.id === 'node.get' && found) {
      const ended = stopped.has(String(found.id))
      return answer({
        node: ended
          ? {
              ...found,
              terminal: { ...(found.terminal as object), state: 'exited', stopped: true },
            }
          : found,
      })
    }
    if ((request.id === 'node.update' || request.id === 'session.stopNode') && found) {
      if (found.id === failOn) {
        f.requests.push(request)
        if (failure === 'unreachable') {
          throw new TypeError('fetch failed')
        }
        if (failure === 'forbidden') {
          return new Response(
            JSON.stringify({
              ok: false,
              error: { code: 'common.forbidden', debugMessage: 'Not yours. Nothing was changed.' },
            }),
            { status: 403 },
          )
        }
        if (failure === 'overlap') {
          return new Response(
            JSON.stringify({
              ok: false,
              error: {
                code: 'layout.would_overlap',
                debugMessage: 'Would overlap. Nothing was changed.',
              },
            }),
          )
        }
        return new Response(
          JSON.stringify({ ok: false, error: { code: 'common.invalid_input', debugMessage: 'x' } }),
        )
      }
      if (request.id === 'session.stopNode') {
        stopped.add(String(found.id))
        return answer({ requested: true, stopped: true })
      }
      return answer({ changed: true, revision: 9, node: found })
    }
    if (request.id === 'space.get' && payload.spaceId === other.id) {
      return answer({ projectId: project.id, space: other })
    }
    return original(url, init)
  }
  const sent = (id: string) => f.requests.filter(r => r.id === id).map(r => r.payload)
  return { ...f, sent }
}

it.each([
  [
    ['node', 'delete', '--kind', 'note', '--space', 'Archive'],
    'opencove node delete --kind note --space Archive --all --dry-run',
  ],
  [
    ['node', 'delete', '--kind', 'note', '--title', 'a $b `c`'],
    "opencove node delete --kind note --title 'a $b `c`' --all --dry-run",
  ],
  [
    ['agent', 'stop', '--root-canvas', '--state', 'exited'],
    'opencove agent stop --state exited --root-canvas --all --dry-run',
  ],
  [
    ['terminal', 'stop', '--state', 'running', '--project', 'Project'],
    'opencove terminal stop --state running --project Project --all --dry-run',
  ],
  [
    ['node', 'update', '--kind', 'task', '--space', 'Archive', '--color', 'red'],
    'opencove node update --kind task --space Archive --color red --all --dry-run',
  ],
  [
    ['node', 'move', '--kind', 'note', '--space', 'Archive', '--to', 'Review'],
    'opencove node move --kind note --space Archive --to Review --all --dry-run',
  ],
])('the "add --all" answer to %j keeps the caller scope', async (argv, next) => {
  const f = fixture([])
  expect(await run(argv, f.io)).toBe(2)
  expect(f.error().next).toEqual([next])
})

it.each([
  ['unreachable', 3],
  ['forbidden', 4],
] as const)(
  'node update keeps committed rows when a later target is %s, and exits with its code',
  async (failure, exitCode) => {
    const f = fixture(
      [task('node-aaaaaa1'), task('node-bbbbbb2'), task('node-cccccc3')],
      'node-bbbbbb2',
      failure,
    )
    const argv = ['node', 'update', '--kind', 'task', '--all', '--color', 'red']
    expect(await run(argv, f.io)).toBe(exitCode)
    expect(f.sent('node.update').map(input => input.nodeId)).toEqual([
      'node-aaaaaa1',
      'node-bbbbbb2',
    ])
    const out = JSON.parse(f.out())
    expect(out).toMatchObject({ changed: 1, failed: 2 })
    expect(out.results).toEqual([
      expect.objectContaining({ target: 'node-aaaaaa1', ok: true, changed: true }),
      expect.objectContaining({ target: 'node-bbbbbb2', ok: false, changed: false }),
      expect.objectContaining({
        target: 'node-cccccc3',
        ok: false,
        changed: false,
        error: expect.objectContaining({ code: 'node.update_not_sent' }),
      }),
    ])
    expect(out.results[1].error.code).not.toBe('node.update_not_sent')
  },
)

it('fails the command, nothing changed, when the first write cannot be sent', async () => {
  const f = fixture([task('node-aaaaaa1'), task('node-bbbbbb2')], 'node-aaaaaa1', 'unreachable')
  expect(await run(['node', 'update', '--kind', 'task', '--all', '--color', 'red'], f.io)).toBe(3)
  expect(f.out()).toBe('')
  expect(f.sent('node.update')).toHaveLength(1)
})

it('exits with the first failed row’s own code: an invalid target is 2, not 1', async () => {
  const f = fixture([task('node-aaaaaa1'), task('node-bbbbbb2')], 'node-aaaaaa1')
  expect(
    await run(
      ['node', 'update', '--node', 'node-aaaaaa1', '--node', 'node-bbbbbb2', '--color', 'red'],
      f.io,
    ),
  ).toBe(2)
  expect(JSON.parse(f.out())).toMatchObject({ changed: 1, failed: 1 })
})

it('terminal stop keeps the stopped rows when a later stop times out the transport', async () => {
  const f = fixture(
    [terminal('node-ddddd01'), terminal('node-ddddd02'), terminal('node-ddddd03')],
    'node-ddddd02',
    'unreachable',
  )
  const argv = [
    'terminal',
    'stop',
    '--node',
    'node-ddddd01',
    '--node',
    'node-ddddd02',
    '--node',
    'node-ddddd03',
  ]
  expect(await run(argv, f.io)).toBe(3)
  const out = JSON.parse(f.out())
  expect(out.results).toEqual([
    expect.objectContaining({ target: 'node-ddddd01', ok: true, changed: true, stopped: true }),
    expect.objectContaining({ target: 'node-ddddd02', ok: false }),
    expect.objectContaining({
      target: 'node-ddddd03',
      ok: false,
      error: expect.objectContaining({ code: 'terminal.stop_not_sent' }),
    }),
  ])
  expect(f.sent('session.stopNode')).toHaveLength(2)
})

it('the single terminal stop passes --including-self to the Worker and reports stopped', async () => {
  const f = fixture([terminal('node-ddddd01')])
  expect(await run(['terminal', 'stop', '--node', 'node-ddddd01', '--including-self'], f.io)).toBe(
    0,
  )
  expect(f.sent('session.stopNode')).toEqual([
    { nodeId: 'node-ddddd01', sessionId: 'session-node-ddddd01', includingSelf: true },
  ])
  expect(JSON.parse(f.out())).toMatchObject({
    changed: true,
    stopped: true,
    exitCode: null,
    state: 'exited',
  })
})

it('a filtered result that left matches out names the whole-project command and says so', async () => {
  const f = fixture([task('node-aaaaaa1', other.id), task('node-bbbbbb2', other.id)])
  let stderr = ''
  f.io.stderr = { write: text => void (stderr += text) }
  const argv = ['node', 'update', '--kind', 'task', '--all', '--color', 'red', '-o', 'json']
  expect(await run(argv, f.io)).toBe(0)
  const out = JSON.parse(f.out())
  expect(out).toMatchObject({ changed: 0, elsewhere: 2 })
  expect(out.next).toEqual([
    'opencove node update --kind task --all --color red -o json --project "@self" --dry-run',
  ])
  expect(stderr).toBe('Nothing matched in Space "Main"; 2 match elsewhere in this project.\n')
  expect(f.sent('node.update')).toEqual([])
})

it('drops --space and --root-canvas from the whole-project command', async () => {
  const f = fixture([task('node-aaaaaa1'), task('node-bbbbbb2', other.id)])
  const argv = ['node', 'delete', '--kind', 'task', '--space', space.id, '--all', '--dry-run']
  f.values['node.delete'] = {
    changed: 1,
    failed: 0,
    dryRun: true,
    requiresIncludingSelf: false,
    revision: 4,
    results: [{ target: 'node-aaaaaa1', ok: true, changed: true }],
    warnings: [],
  }
  expect(await run(argv, f.io)).toBe(0)
  expect(JSON.parse(f.out()).next).toEqual([
    'opencove node delete --kind task --all --dry-run --project "@self"',
  ])
})

/** A released Worker: it does not advertise the input fields added since. */
const withReleasedWorker = (f: ReturnType<typeof fixture>) => {
  const capabilities = f.values['system.capabilities'] as { features: Record<string, boolean> }
  f.values['system.capabilities'] = {
    ...capabilities,
    features: { ...capabilities.features, controlSurfaceInputsV2: false },
  }
  return f
}

it.each([[['--title', 'Review']], [['--x', '5000', '--y', '0']], [['--text', 'Draft']]])(
  'node update --dry-run on one node keeps the single form for %j',
  async options => {
    const f = fixture([{ ...task('node-aaaaaa1'), kind: 'note', data: { kind: 'note', text: '' } }])
    expect(
      await run(['node', 'update', '--node', 'node-aaaaaa1', ...options, '--dry-run'], f.io),
    ).toBe(0)
    expect(f.sent('node.update')).toEqual([
      expect.objectContaining({ nodeId: 'node-aaaaaa1', dryRun: true }),
    ])
    expect(JSON.parse(f.out()).results).toBeUndefined()
  },
)

it('node update --dry-run on one node exits 5 on a Worker without the preview, sending nothing', async () => {
  const f = withReleasedWorker(fixture([task('node-aaaaaa1')]))
  expect(
    await run(['node', 'update', '--node', 'node-aaaaaa1', '--title', 'R', '--dry-run'], f.io),
  ).toBe(5)
  expect(f.sent('node.update')).toEqual([])
})

it('node update without a target asks for --node, whatever the options', async () => {
  const f = fixture([])
  expect(await run(['node', 'update', '--title', 'Review'], f.io)).toBe(2)
  expect(f.error().message).toContain('Missing --node')
})

it('a bulk node update dry run asks the Worker: a row the real run refuses is shown refused', async () => {
  const f = fixture([task('node-aaaaaa1'), task('node-bbbbbb2')], 'node-bbbbbb2', 'overlap')
  const argv = ['node', 'update', '--kind', 'task', '--all', '--width', '2000', '--dry-run']
  expect(await run(argv, f.io)).toBe(1)
  expect(f.sent('node.update')).toEqual([
    expect.objectContaining({ nodeId: 'node-aaaaaa1', dryRun: true }),
    expect.objectContaining({ nodeId: 'node-bbbbbb2', dryRun: true }),
  ])
  const out = JSON.parse(f.out())
  expect(out).toMatchObject({ dryRun: true, changed: 1, failed: 1 })
  expect(out.results[1]).toMatchObject({
    target: 'node-bbbbbb2',
    ok: false,
    error: { code: 'layout.would_overlap' },
  })
})

it.each([
  [['node', 'delete', '--kind', '', '--all']],
  [['node', 'delete', '--kind', ',', '--all', '--dry-run']],
  [['node', 'delete', '--kind=', '--all']],
  [['node', 'update', '--kind', '', '--all', '--color', 'red']],
  [['node', 'move', '--kind', ' , ', '--all', '--to', 'Archive']],
])(
  'an empty --kind in %j names no kind: refused before connecting, never "every kind"',
  async argv => {
    const f = fixture([task('node-aaaaaa1'), terminal('node-bbbbbb2')])
    expect(await run(argv, f.io)).toBe(2)
    expect(f.requests).toEqual([])
    expect(f.error().message).toMatch(
      /^--kind needs a kind: .*; it was empty\. Nothing was changed\.$/,
    )
  },
)
