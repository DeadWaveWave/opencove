// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, project, space, who } from './cliIdentity.helpers'

const frame = { x: 0, y: 0, width: 200, height: 160 }
const base = { projectId: project.id, spaceId: space.id, frame }
const agent = (id: string, spawnedBy: string | null, linkedTaskId?: string) => ({
  ...base,
  id,
  kind: 'agent',
  title: `Agent ${id}`,
  status: 'running',
  spawnedBy,
  data: { kind: 'agent', ...(linkedTaskId ? { taskNodeId: linkedTaskId } : {}) },
  linkedTaskId,
})
const terminal = (id: string, state: string) => ({
  ...base,
  id,
  kind: 'terminal',
  title: `Terminal ${id}`,
  data: {},
  terminal: {
    state,
    sessionId: state === 'running' ? `session-${id}` : null,
    exitCode: null,
    startedAt: null,
    endedAt: null,
    command: null,
  },
})
/** What a preview sends for a running terminal: the stop itself, as a dry run. */
const probe = (id: string, selected: Record<string, unknown> = {}) => ({
  nodeId: id,
  sessionId: `session-${id}`,
  includingSelf: true,
  dryRun: true,
  ...selected,
})
/** What `terminal stop --state running --all` selected with, sent with every stop. */
const selectedRunning = {
  expectedKinds: ['terminal'],
  expectedState: 'running',
  expectedSpaceIds: ['space-123456'],
}
const nodes = [
  agent('node-aaaaaa1', who.nodeId, 'node-task001'),
  agent('node-bbbbbb2', who.nodeId),
  agent('node-cccccc3', null),
  terminal('node-ddddd04', 'running'),
  terminal('node-eeeee05', 'exited'),
  terminal(who.nodeId, 'running'),
  {
    ...base,
    id: 'node-task001',
    kind: 'task',
    title: 'Review',
    data: { kind: 'task', status: 'todo' },
  },
]

/**
 * A Worker double: node.get per node, node.delete per target. session.stopNode ends a run, and
 * as on a real Worker the end is recorded a moment later: the first read after it still says
 * running. A dry-run stop ends nothing; a stop of a node in `refused` is forbidden either way.
 */
function fixture(refused: readonly string[] = []) {
  const f = identityFixture(true)
  const stopped = new Map<string, number>()
  const original = f.io.fetch!
  f.io.fetch = async (url, init) => {
    const request = JSON.parse(String(init?.body ?? '{}'))
    const payload = request.payload ?? {}
    const answer = (value: unknown) => {
      f.requests.push(request)
      return new Response(JSON.stringify({ ok: true, value }))
    }
    if (request.id === 'node.list') {
      const listed = nodes.filter(item => !payload.kind || item.kind === payload.kind)
      return answer({
        projectId: project.id,
        spaceId: space.id,
        revision: 3,
        nodes: listed.filter(
          item => !payload.spawnedByNodeId || item.spawnedBy === payload.spawnedByNodeId,
        ),
      })
    }
    const found = nodes.find(item => item.id === payload.nodeId)
    if (request.id === 'node.get' && found) {
      const reads = stopped.get(found.id)
      if (reads !== undefined) {
        stopped.set(found.id, reads + 1)
      }
      const done = reads !== undefined && reads >= 1 && 'terminal' in found
      return answer({
        node: done
          ? {
              ...found,
              terminal: { ...found.terminal, state: 'exited', exitCode: null, stopped: true },
            }
          : found,
      })
    }
    if (request.id === 'session.stopNode') {
      f.requests.push(request)
      if (refused.includes(payload.nodeId)) {
        return new Response(JSON.stringify({ ok: false, error: { code: 'common.forbidden' } }))
      }
      if (!payload.dryRun) {
        stopped.set(payload.nodeId, 0)
      }
      return new Response(JSON.stringify({ ok: true, value: {} }))
    }
    if (request.id === 'node.delete' && (payload.nodeIds || payload.nodeId)) {
      const ids: string[] = payload.nodeIds ?? [payload.nodeId]
      return answer({
        ...(payload.nodeId
          ? { nodeId: payload.nodeId, runtimeCleanup: { attempted: true, ok: true } }
          : {}),
        changed: ids.length,
        failed: 0,
        dryRun: payload.dryRun === true,
        requiresIncludingSelf: false,
        revision: 7,
        warnings: [],
        results: ids.map((id: string) => {
          const item = nodes.find(n => n.id === id)!
          return {
            target: id,
            ok: true,
            changed: true,
            node: {
              id,
              kind: item.kind,
              title: item.title,
              linkedTaskId: (item as { linkedTaskId?: string }).linkedTaskId,
              // The task's status before the close (this double's task is in progress).
              linkedTaskStatus: (item as { linkedTaskId?: string }).linkedTaskId ? 'doing' : null,
            },
          }
        }),
      })
    }
    return original(url, init)
  }
  const sent = (id: string) => f.requests.filter(r => r.id === id).map(r => r.payload)
  return { ...f, sent }
}

it('stops the agents the caller started in one close and reports each linked task', async () => {
  const f = fixture()
  expect(await run(['agent', 'stop', '--spawned-by', '@self', '--all'], f.io)).toBe(0)
  expect(f.sent('node.list')[0]).toMatchObject({ kind: 'agent', spawnedByNodeId: who.nodeId })
  // The close keeps what the filter selected: agents of the caller's Space.
  expect(f.sent('node.delete')).toEqual([
    {
      nodeIds: ['node-aaaaaa1', 'node-bbbbbb2'],
      expectedKinds: ['agent'],
      expectedSpaceIds: [space.id],
    },
  ])
  expect(JSON.parse(f.out())).toMatchObject({
    changed: 2,
    failed: 0,
    dryRun: false,
    revision: 7,
    scope: { space: { id: space.id } },
    results: [
      {
        target: 'node-aaaaaa1',
        ok: true,
        changed: true,
        node: { id: 'node-aaaaaa1', kind: 'agent', title: 'Agent node-aaaaaa1' },
        task: { id: 'node-task001', title: 'Review', status: { from: 'doing', to: 'todo' } },
      },
      { target: 'node-bbbbbb2', ok: true, changed: true, task: null },
    ],
  })
})

it('a creator filter keeps the caller’s own Space; the project is read only when named', async () => {
  const scopeOf = (f: ReturnType<typeof fixture>) =>
    f.sent('node.list').find(sent => sent.spawnedByNodeId === who.nodeId)
  const own = fixture()
  expect(await run(['agent', 'stop', '--spawned-by', '@self', '--all', '--dry-run'], own.io)).toBe(
    0,
  )
  expect(scopeOf(own)).toMatchObject({ space: { kind: 'spaceId', spaceId: space.id } })
  expect(scopeOf(own)).not.toHaveProperty('projectId')

  const named = fixture()
  const wide = ['agent', 'stop', '--spawned-by', '@self', '--all', '--project', project.id]
  expect(await run([...wide, '--dry-run'], named.io)).toBe(0)
  expect(scopeOf(named)).toMatchObject({ projectId: project.id })
  expect(scopeOf(named)).not.toHaveProperty('space')
})

it('agent stop with a filter but no --all answers with a dry run', async () => {
  const f = fixture()
  expect(await run(['agent', 'stop', '--spawned-by', '@self'], f.io)).toBe(2)
  expect(f.error().next).toEqual(['opencove agent stop --spawned-by "@self" --all --dry-run'])
  expect(f.sent('node.delete')).toEqual([])
})

it('agent stop with several targets refuses a terminal as a failed row', async () => {
  const f = fixture()
  expect(
    await run(['agent', 'stop', '--node', 'node-cccccc3', '--node', 'node-ddddd04'], f.io),
  ).toBe(1)
  expect(f.sent('node.delete')).toEqual([{ nodeIds: ['node-cccccc3'], expectedKinds: ['agent'] }])
  expect(JSON.parse(f.out()).results[1]).toMatchObject({
    target: 'node-ddddd04',
    ok: false,
    error: { code: 'node.unsupported_operation' },
  })
})

it('agent stop --node X --dry-run sends a dry-run close and keeps the single-target shape', async () => {
  const f = fixture()
  expect(await run(['agent', 'stop', '--node', 'node-cccccc3', '--dry-run'], f.io)).toBe(0)
  expect(f.sent('node.delete')).toEqual([{ nodeId: 'node-cccccc3', dryRun: true }])
  const out = JSON.parse(f.out())
  expect(out).toMatchObject({
    changed: true,
    dryRun: true,
    nodeId: 'node-cccccc3',
    // What the real run would return: the window would close.
    closed: true,
    requiresIncludingSelf: false,
    task: null,
  })
  expect(out).not.toHaveProperty('results')
})

it('agent stop with several --node and --dry-run keeps the set shape', async () => {
  const f = fixture()
  expect(
    await run(
      ['agent', 'stop', '--node', 'node-bbbbbb2', '--node', 'node-cccccc3', '--dry-run'],
      f.io,
    ),
  ).toBe(0)
  expect(f.sent('node.delete')).toEqual([
    { nodeIds: ['node-bbbbbb2', 'node-cccccc3'], dryRun: true, expectedKinds: ['agent'] },
  ])
  expect(JSON.parse(f.out())).toMatchObject({ dryRun: true, changed: 2 })
})

it.each([
  ['node-ddddd04', true],
  ['node-eeeee05', false],
])(
  'terminal stop --node %s --dry-run keeps the single-target shape, changed %s',
  async (id, changed) => {
    const f = fixture()
    expect(await run(['terminal', 'stop', '--node', id, '--dry-run'], f.io)).toBe(0)
    // A running terminal is asked for as a dry run, so the Worker can refuse what the run would.
    expect(f.sent('session.stopNode')).toEqual(changed ? [probe(id)] : [])
    const out = JSON.parse(f.out())
    expect(out).toMatchObject({ changed, dryRun: true, node: { id }, requiresIncludingSelf: false })
    expect(out).not.toHaveProperty('results')
    expect(out).not.toHaveProperty('stopped')
  },
)

it('terminal stop --node @self --dry-run says the real run needs --including-self', async () => {
  const f = fixture()
  expect(await run(['terminal', 'stop', '--node', who.nodeId, '--dry-run'], f.io)).toBe(0)
  expect(JSON.parse(f.out())).toMatchObject({
    changed: true,
    dryRun: true,
    requiresIncludingSelf: true,
  })
  expect(f.sent('session.stopNode')).toEqual([probe(who.nodeId)])
})

it.each([[['--node', 'node-ddddd04']], [['--state', 'running', '--all']]])(
  'terminal stop %j --dry-run is refused where the stop would be',
  async target => {
    const real = fixture(['node-ddddd04'])
    const realExit = await run(['terminal', 'stop', ...target, '--including-self'], real.io)
    const preview = fixture(['node-ddddd04'])
    expect(await run(['terminal', 'stop', ...target, '--dry-run'], preview.io)).toBe(realExit)
    expect(realExit).toBe(4)
    expect(preview.error()).toMatchObject({ code: real.error().code })
    expect(preview.sent('session.stopNode').every(sent => sent.dryRun === true)).toBe(true)
  },
)

it('refuses a filtered stop that holds the caller’s own terminal, before stopping any', async () => {
  const f = fixture()
  expect(await run(['terminal', 'stop', '--state', 'running', '--all'], f.io)).toBe(2)
  expect(f.error()).toMatchObject({
    code: 'common.invalid_input',
    next: ['opencove terminal stop --state running --all --including-self'],
  })
  expect(f.sent('session.stopNode')).toEqual([])
})

it('terminal stop with several targets stops the running ones', async () => {
  const f = fixture()
  expect(
    await run(['terminal', 'stop', '--node', 'node-ddddd04', '--node', 'node-eeeee05'], f.io),
  ).toBe(0)
  expect(f.sent('session.stopNode')).toEqual([
    { nodeId: 'node-ddddd04', sessionId: 'session-node-ddddd04', expectedKinds: ['terminal'] },
  ])
  expect(JSON.parse(f.out())).toMatchObject({
    changed: 1,
    failed: 0,
    results: [
      {
        target: 'node-ddddd04',
        ok: true,
        changed: true,
        state: 'exited',
        stopped: true,
        exitCode: null,
      },
      { target: 'node-eeeee05', ok: true, changed: false, state: 'exited' },
    ],
  })
})

it('terminal stop rows say stopped for a terminal an earlier stop ended', async () => {
  const earlier = terminal('node-fffff06', 'exited')
  nodes.push({ ...earlier, terminal: { ...earlier.terminal, stopped: true } } as never)
  try {
    const f = fixture()
    const args = ['terminal', 'stop', '--node', 'node-fffff06', '--node', 'node-eeeee05']
    expect(await run([...args, '--dry-run'], f.io)).toBe(0)
    const [first, second] = JSON.parse(f.out()).results
    expect(first).toMatchObject({ changed: false, state: 'exited', stopped: true })
    expect(second).not.toHaveProperty('stopped')
  } finally {
    nodes.pop()
  }
})

it('terminal stop --dry-run reports the running ones and stops nothing', async () => {
  const f = fixture()
  expect(await run(['terminal', 'stop', '--state', 'running', '--all', '--dry-run'], f.io)).toBe(0)
  expect(f.sent('session.stopNode')).toEqual([
    probe('node-ddddd04', selectedRunning),
    probe(who.nodeId, selectedRunning),
  ])
  expect(JSON.parse(f.out())).toMatchObject({
    dryRun: true,
    changed: 2,
    requiresIncludingSelf: true,
  })
})

it('agent stop rows report the task status change of the close, the same in a dry run', async () => {
  const rows = []
  for (const dryRun of [true, false]) {
    const f = fixture()
    const args = ['agent', 'stop', '--spawned-by', '@self', '--all']
    // eslint-disable-next-line no-await-in-loop -- One run, then the other, on the same state.
    expect(await run(dryRun ? [...args, '--dry-run'] : args, f.io)).toBe(0)
    rows.push(JSON.parse(f.out()).results[0].task)
  }
  expect(rows[0]).toEqual({
    id: 'node-task001',
    title: 'Review',
    status: { from: 'doing', to: 'todo' },
  })
  expect(rows[1]).toEqual(rows[0])
})
