// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, node } from './cliIdentity.helpers'

const cleanup = { attempted: true, ok: true }

function fixture(kind = 'agent', sessionId: string | null = 'session') {
  const f = identityFixture()
  let stderr = ''
  f.io.stderr.write = text => {
    stderr += text
  }
  f.values['system.capabilities'] = {
    features: { agentHistoryAfterCloseV1: true, controlSurfaceInputsV2: true },
  }
  f.values['node.get'] = { node: { ...node, kind, sessionId } }
  f.values['node.delete'] = {
    revision: 2,
    projectId: node.projectId,
    spaceId: node.spaceId,
    nodeId: node.id,
    runtimeCleanup: cleanup,
  }
  return {
    ...f,
    stderr: () => stderr,
    error: () => JSON.parse(stderr.trim().split('\n').at(-1)!).error,
  }
}
const stop = ['agent', 'stop', '--node', 'Shell']

it('closes an agent window with node.delete, never with session.stopNode', async () => {
  const f = fixture()
  expect(await run(stop, f.io)).toBe(0)
  const ids = f.requests.map(r => r.id).filter(id => ['node.get', 'node.delete'].includes(id))
  expect(ids).toContain('node.get')
  expect(ids.filter(id => id === 'node.delete')).toHaveLength(1)
  expect(ids.at(-1)).toBe('node.delete') // The window is read first and only then closed.
  expect(f.requests.find(r => r.id === 'node.delete')?.payload).toEqual({ nodeId: node.id })
  expect(
    f.requests.some(r =>
      [
        'session.stopNode',
        'session.kill',
        'session.writeNode',
        'system.operation.describe',
      ].includes(r.id),
    ),
  ).toBe(false)
})

it('returns the node, its session, closed: true and the runtime cleanup', async () => {
  const f = fixture()
  expect(await run(stop, f.io)).toBe(0)
  expect(JSON.parse(f.out())).toEqual({
    changed: true,
    nodeId: node.id,
    sessionId: 'session',
    closed: true,
    runtimeCleanup: cleanup,
    task: null,
  })
  expect(f.stderr()).toBe('')
})

it('reports the linked task the close put back, with its status after the close', async () => {
  const f = fixture()
  f.values['node.delete'] = {
    revision: 2,
    results: [
      {
        target: node.id,
        ok: true,
        changed: true,
        node: { id: node.id, kind: 'agent', title: 'Lead', linkedTaskId: 'task-123456' },
      },
    ],
    nodeId: node.id,
    runtimeCleanup: cleanup,
  }
  const agentNode = f.values['node.get']
  const taskNode = {
    node: {
      ...node,
      id: 'task-123456',
      kind: 'task',
      title: 'Review',
      data: { kind: 'task', status: 'todo' },
    },
  }
  Object.defineProperty(f.values, 'node.get', {
    get: () => (f.requests.some(r => r.id === 'node.delete') ? taskNode : agentNode),
  })
  expect(await run(stop, f.io)).toBe(0)
  expect(JSON.parse(f.out())).toMatchObject({
    closed: true,
    // An older Worker does not say the status before the close.
    task: { id: 'task-123456', title: 'Review', status: { from: null, to: 'todo' } },
  })
  expect(f.requests.at(-1)).toMatchObject({ id: 'node.get', payload: { nodeId: 'task-123456' } })
})

it('reports in a dry run what the real run returns: closed, and the task status change', async () => {
  const results = []
  const stderrs = []
  for (const dryRun of [true, false]) {
    const f = fixture()
    f.values['node.delete'] = {
      revision: 2,
      results: [
        {
          target: node.id,
          ok: true,
          changed: true,
          node: {
            id: node.id,
            kind: 'agent',
            title: 'Lead',
            linkedTaskId: 'task-123456',
            linkedTaskStatus: 'doing',
          },
        },
      ],
      nodeId: node.id,
      runtimeCleanup: cleanup,
    }
    const agentNode = f.values['node.get']
    // The task is in progress until the real close puts it back.
    const taskNode = (status: string) => ({
      node: {
        ...node,
        id: 'task-123456',
        kind: 'task',
        title: 'Review',
        data: { kind: 'task', status },
      },
    })
    Object.defineProperty(f.values, 'node.get', {
      get: () =>
        f.requests.at(-1)?.payload?.nodeId === 'task-123456'
          ? taskNode(!dryRun && f.requests.some(r => r.id === 'node.delete') ? 'todo' : 'doing')
          : agentNode,
    })
    // eslint-disable-next-line no-await-in-loop -- The dry run, then the real run, on the same state.
    expect(await run(dryRun ? [...stop, '--dry-run'] : stop, f.io)).toBe(0)
    const { closed, task } = JSON.parse(f.out())
    results.push({ closed, task })
    stderrs.push(f.stderr())
  }
  expect(results[0]).toEqual({
    closed: true,
    task: { id: 'task-123456', title: 'Review', status: { from: 'doing', to: 'todo' } },
  })
  expect(results[1]).toEqual(results[0])
  expect(stderrs).toEqual([
    `Dry run: would close agent ${JSON.stringify(node.title)}; task "Review" would go back to todo. Nothing was changed.\n`,
    '',
  ])
})

it('says in a dry run that it would close the agent, also when no task is linked', async () => {
  const f = fixture()
  f.values['node.delete'] = {
    revision: 2,
    results: [{ target: node.id, ok: true, changed: true, node: { id: node.id, kind: 'agent' } }],
  }
  expect(await run([...stop, '--dry-run'], f.io)).toBe(0)
  expect(JSON.parse(f.out())).toMatchObject({
    changed: true,
    dryRun: true,
    closed: true,
    task: null,
  })
  expect(f.stderr()).toBe(
    `Dry run: would close agent ${JSON.stringify(node.title)}. Nothing was changed.\n`,
  )
})

it('keeps a finished task status in a dry run: only a task in progress goes back to todo', async () => {
  const f = fixture()
  f.values['node.delete'] = {
    revision: 2,
    results: [
      {
        target: node.id,
        ok: true,
        changed: true,
        // An older Worker: no status before; the dry run reads the task as it is now.
        node: { id: node.id, kind: 'agent', title: 'Lead', linkedTaskId: 'task-123456' },
      },
    ],
  }
  const agentNode = f.values['node.get']
  const taskNode = {
    node: {
      ...node,
      id: 'task-123456',
      kind: 'task',
      title: 'Review',
      data: { kind: 'task', status: 'ai_done' },
    },
  }
  Object.defineProperty(f.values, 'node.get', {
    get: () => (f.requests.at(-1)?.payload?.nodeId === 'task-123456' ? taskNode : agentNode),
  })
  expect(await run([...stop, '--dry-run'], f.io)).toBe(0)
  expect(JSON.parse(f.out()).task).toEqual({
    id: 'task-123456',
    title: 'Review',
    status: { from: 'ai_done', to: 'ai_done' },
  })
  expect(f.stderr()).toBe(
    `Dry run: would close agent ${JSON.stringify(node.title)}; task "Review" stays ai_done. Nothing was changed.\n`,
  )
})

it('closes an agent window that has no session, such as one that already exited', async () => {
  const f = fixture('agent', null)
  expect(await run(stop, f.io)).toBe(0)
  // The window closes even when its process already ended, so the stop still changed something.
  expect(JSON.parse(f.out())).toMatchObject({ changed: true, sessionId: null, closed: true })
})

it('prints a notice and still exits 0 when the runtime cleanup could not be confirmed', async () => {
  const f = fixture()
  f.values['node.delete'] = {
    nodeId: node.id,
    runtimeCleanup: { attempted: true, ok: false },
  }
  expect(await run(stop, f.io)).toBe(0)
  expect(JSON.parse(f.out())).toMatchObject({
    closed: true,
    runtimeCleanup: { attempted: true, ok: false },
  })
  expect(f.stderr()).toBe(
    'Notice: the window was closed, but OpenCove could not confirm that its agent process stopped.\n',
  )
})

it('refuses a terminal, names terminal stop then node delete, and changes nothing', async () => {
  const f = fixture('terminal')
  expect(await run(stop, f.io)).toBe(1)
  expect(f.out()).toBe('')
  expect(f.error()).toMatchObject({
    code: 'node.unsupported_operation',
    message: expect.stringMatching(/terminal.*Nothing was changed\.$/),
    hint: 'The first next command ends its process and keeps the window; the second removes the window.',
    next: [`opencove terminal stop --node ${node.id}`, `opencove node delete --node ${node.id}`],
  })
  expect(f.requests.some(r => ['node.delete', 'session.stopNode'].includes(r.id))).toBe(false)
})

it('answers agent.not_found for a window that is neither an agent nor a terminal', async () => {
  const f = fixture('note')
  expect(await run(stop, f.io)).toBe(1)
  expect(f.error().code).toBe('agent.not_found')
  expect(f.requests.some(r => r.id === 'node.delete')).toBe(false)
})

it('resolves the full literal name that the canvas displays', async () => {
  const f = fixture()
  const named = { ...node, kind: 'agent', sessionId: 'session', title: 'codex · Reviewer' }
  f.values['node.list'] = { nodes: [named] }
  f.values['node.get'] = { node: named }
  expect(await run(['agent', 'stop', '--node', 'codex · Reviewer'], f.io)).toBe(0)
  expect(f.requests.find(r => r.id === 'node.delete')?.payload).toEqual({ nodeId: node.id })
})

it('reads the node fresh and does not close it after the Worker refuses the delete', async () => {
  const f = fixture()
  const fetch = f.io.fetch
  f.io.fetch = async (url, init) =>
    JSON.parse(String(init?.body)).id === 'node.delete'
      ? new Response(JSON.stringify({ ok: false, error: { code: 'node.not_found' } }))
      : fetch(url, init)
  expect(await run(stop, f.io)).toBe(1)
  expect(f.out()).toBe('')
  expect(f.error().code).toBe('node.not_found')
})

it('requires --node, and its offline help says it closes the window and keeps replies', async () => {
  const f = fixture()
  expect(await run(['agent', 'stop'], f.io)).toBe(2)
  expect(f.fetch).not.toHaveBeenCalled()
  expect(await run(['agent', 'stop', '--help'], f.io)).toBe(0)
  const help = f.out()
  expect(help).toContain('the same as Close in the app')
  expect(help).toContain('30 days')
  expect(help).toContain('Terminals are refused')
  expect(help).not.toContain('not_running')
  expect(help).not.toContain('keeping the canvas node')
  expect(f.fetch).not.toHaveBeenCalled()
})

const skewNotice =
  'Notice: this OpenCove Worker is older than the CLI; the closed window’s replies may not stay readable.\n'

it.each([
  ['advertises nothing', { features: {} }],
  ['advertises the flag false', { features: { agentHistoryAfterCloseV1: false } }],
])(
  'says once, after the close, that an older Worker may not keep replies (%s)',
  async (_n, caps) => {
    const f = fixture()
    f.values['system.capabilities'] = caps
    expect(await run(stop, f.io)).toBe(0)
    expect(JSON.parse(f.out())).toMatchObject({ closed: true })
    expect(f.stderr()).toBe(skewNotice)
    const ids = f.requests.map(r => r.id)
    expect(ids.lastIndexOf('system.capabilities')).toBeGreaterThan(ids.indexOf('node.delete'))
  },
)

it('prints both notices, cleanup first, when an older Worker also fails the cleanup', async () => {
  const f = fixture()
  f.values['system.capabilities'] = { features: {} }
  f.values['node.delete'] = { nodeId: node.id, runtimeCleanup: { attempted: true, ok: false } }
  expect(await run(stop, f.io)).toBe(0)
  expect(f.stderr()).toBe(
    'Notice: the window was closed, but OpenCove could not confirm that its agent process stopped.\n' +
      skewNotice,
  )
})

it('prints no skew notice when the Worker keeps replies after Close', async () => {
  const f = fixture()
  expect(await run(stop, f.io)).toBe(0)
  expect(f.stderr()).toBe('')
})

it('never turns a failed capabilities read into a failed close', async () => {
  const f = fixture()
  const fetch = f.io.fetch
  f.io.fetch = async (url, init) =>
    JSON.parse(String(init?.body)).id === 'system.capabilities'
      ? new Response(JSON.stringify({ ok: false, error: { code: 'common.unexpected' } }))
      : fetch(url, init)
  expect(await run(stop, f.io)).toBe(0)
  expect(JSON.parse(f.out())).toMatchObject({ closed: true })
  expect(f.stderr()).toBe('')
})

it('closes a remote agent window through node.delete like a local one (PQ3)', async () => {
  const f = fixture()
  f.values['node.get'] = {
    node: {
      ...node,
      kind: 'agent',
      sessionId: 'remote-session',
      workerBinding: { endpointId: 'ssh-box', mountId: 'mount-1' },
    },
  }
  expect(await run(stop, f.io)).toBe(0)
  expect(JSON.parse(f.out())).toEqual({
    changed: true,
    nodeId: node.id,
    sessionId: 'remote-session',
    closed: true,
    runtimeCleanup: cleanup,
    task: null,
  })
  expect(f.requests.find(r => r.id === 'node.delete')?.payload).toEqual({ nodeId: node.id })
  expect(f.requests.some(r => r.id === 'session.stopNode')).toBe(false)
})

it('reads the node itself fresh, past the cached read of the selector’s exact-ID probe', async () => {
  const f = fixture()
  const id = '3f2b8c1e-9d4a-4e6b-8a57-0c1d2e3f4a5b'
  f.values['node.get'] = { node: { ...node, id, kind: 'agent', sessionId: 'session' } }
  expect(await run(['agent', 'stop', '--node', id], f.io)).toBe(0)
  expect(f.requests.filter(r => r.id === 'node.get')).toHaveLength(2)
})

it('a dry run of your own window without --including-self says the real run is refused', async () => {
  const f = fixture()
  f.values['node.delete'] = {
    revision: 2,
    dryRun: true,
    requiresIncludingSelf: true,
    results: [{ target: node.id, ok: true, changed: true, node: { id: node.id, kind: 'agent' } }],
  }
  expect(await run([...stop, '--dry-run'], f.io)).toBe(0)
  const out = f.out()
  expect(out.startsWith('{"dryRun":true,')).toBe(true)
  expect(JSON.parse(out)).toMatchObject({
    changed: false,
    closed: false,
    requiresIncludingSelf: true,
  })
  expect(f.stderr()).toBe(
    'Dry run: the real run would be refused: it includes your own node, which needs --including-self. Nothing was changed.\n',
  )
  // With --including-self the real run closes it, and the dry run says so.
  const g = fixture()
  g.values['node.delete'] = f.values['node.delete']
  expect(await run([...stop, '--dry-run', '--including-self'], g.io)).toBe(0)
  expect(JSON.parse(g.out())).toMatchObject({ changed: true, closed: true })
  expect(g.stderr()).toMatch(/^Dry run: would close agent .*\. Nothing was changed\.\n$/)
})
