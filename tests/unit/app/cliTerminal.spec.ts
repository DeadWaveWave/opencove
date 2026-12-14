// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { grantTargetRefusalDetails } from '../../../src/shared/errors/grantTargetRefusal'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, who } from './cliIdentity.helpers'
import { cursorOfForTests } from '../../../src/app/cli/commands/terminalRun'

const ID = '11111111-2222-4333-8444-555555555555'
const STARTED = '2026-01-01T10:00:00.000Z'
const ENDED = '2026-01-01T10:00:04.000Z'

function terminalNode(record: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return {
    id: ID,
    kind: 'terminal',
    title: 'Tests',
    projectId: who.projectId,
    spaceId: who.spaceId,
    frame: { x: 0, y: 0, width: 520, height: 360 },
    data: { kind: 'terminal' },
    sessionId: 'session-1',
    terminal: {
      state: 'running',
      sessionId: 'session-1',
      exitCode: null,
      startedAt: STARTED,
      endedAt: null,
      command: 'npm test',
      ...record,
    },
    ...extra,
  }
}
const running = terminalNode({})
const exited = (exitCode: number) => terminalNode({ state: 'exited', exitCode, endedAt: ENDED })
const snapshot = (text: string) => ({
  sessionId: 'session-1',
  cols: 80,
  rows: 5,
  bufferKind: 'normal',
  serializedScreen: text,
})

type Handler = (payload: Record<string, unknown>, call: number) => unknown

/** Routes each operation to a handler; `nodeGets` answers successive node.get calls in order. */
function fixture(options: {
  nodeGets?: (Record<string, unknown> | 'unreachable')[]
  handlers?: Record<string, Handler>
  inside?: boolean
}) {
  const f = identityFixture(options.inside ?? true)
  const calls = new Map<string, number>()
  const base = f.io.fetch
  f.io.fetch = async (url, init) => {
    if (new URL(String(url)).pathname !== '/invoke') {
      return base(url, init)
    }
    const request = JSON.parse(String(init?.body))
    const call = calls.get(request.id) ?? 0
    calls.set(request.id, call + 1)
    f.requests.push(request)
    const reply = (value: unknown) =>
      new Response(JSON.stringify({ __opencoveControlEnvelope: true, ok: true, value }))
    if (request.id === 'node.get' && options.nodeGets) {
      const next = options.nodeGets[Math.min(call, options.nodeGets.length - 1)]
      if (next === 'unreachable') {
        throw new TypeError('fetch failed')
      }
      return reply({ node: next })
    }
    const handler = options.handlers?.[request.id]
    if (handler) {
      const value = handler(request.payload, call)
      if (value instanceof Response) {
        return value
      }
      return reply(value)
    }
    return reply(Object.hasOwn(f.values, request.id) ? f.values[request.id] : {})
  }
  return Object.assign(f, { calls: (id: string) => calls.get(id) ?? 0 })
}
const failure = (status: number, error: Record<string, unknown>) =>
  new Response(JSON.stringify({ __opencoveControlEnvelope: true, ok: false, error }), { status })

describe('terminal run', () => {
  it('creates a terminal through node.create and returns without waiting', async () => {
    const f = fixture({
      handlers: {
        'node.create': () => ({
          revision: 7,
          projectId: who.projectId,
          spaceId: who.spaceId,
          node: running,
        }),
      },
      nodeGets: [{ ...running, id: who.nodeId, kind: 'agent' }],
    })
    expect(await run(['terminal', 'run', 'npm test', '--title', 'Tests'], f.io)).toBe(0)
    expect(f.requests.find(r => r.id === 'node.create')?.payload).toMatchObject({
      kind: 'terminal',
      title: 'Tests',
      space: { kind: 'spaceId', spaceId: who.spaceId },
      data: { shell: null, command: 'npm test', profileId: null },
    })
    expect(JSON.parse(f.out())).toEqual({
      changed: true,
      revision: 7,
      node: { id: ID, title: 'Tests', projectId: who.projectId, spaceId: who.spaceId },
      sessionId: 'session-1',
      state: 'running',
      exitCode: null,
      startedAt: STARTED,
      endedAt: null,
      command: 'npm test',
      // Not recorded on this node: null, never a guess.
      cwd: null,
      pushed: [],
      warnings: [],
    })
  })

  it('names the directory the terminal started in, in run and get', async () => {
    const inRepo = { ...running, data: { kind: 'terminal', executionDirectory: '/repo/app' } }
    const f = fixture({
      handlers: { 'node.create': () => ({ revision: 7, node: inRepo }) },
      nodeGets: [{ ...running, id: who.nodeId, kind: 'agent' }],
    })
    expect(await run(['terminal', 'run', 'npm test'], f.io)).toBe(0)
    expect(JSON.parse(f.out())).toMatchObject({ cwd: '/repo/app' })
    const g = fixture({ nodeGets: [inRepo] })
    expect(await run(['terminal', 'get', '--node', ID], g.io)).toBe(0)
    expect(JSON.parse(g.out())).toMatchObject({ state: 'running', cwd: '/repo/app' })
  })

  it('says on stderr that a non-zero exit is the command’s own', async () => {
    const f = fixture({
      handlers: {
        'node.create': () => ({ revision: 7, node: running }),
        'session.presentationSnapshot': () => snapshot('FAIL\r\n'),
      },
      nodeGets: [{ ...running, id: who.nodeId, kind: 'agent' }, exited(3)],
    })
    expect(await run(['terminal', 'run', 'npm test', '--wait'], f.io)).toBe(1)
    expect(f.err()).toContain(
      '"npm test" ran to its end and exited 3; opencove exits 1 to report that. The result is complete.\n',
    )
    const ok = fixture({
      handlers: {
        'node.create': () => ({ revision: 7, node: running }),
        'session.presentationSnapshot': () => snapshot('ok\r\n'),
      },
      nodeGets: [{ ...running, id: who.nodeId, kind: 'agent' }, exited(0)],
    })
    expect(await run(['terminal', 'run', 'npm test', '--wait'], ok.io)).toBe(0)
    expect(ok.err()).not.toContain('exited')
  })

  it('reports what automatic placement pushed aside and could not clear', async () => {
    const pushed = [
      { id: 'node-456', kind: 'node', title: 'Notes', from: { x: 0, y: 0 }, to: { x: 480, y: 0 } },
    ]
    const warnings = ['space_overlap']
    const f = fixture({
      handlers: { 'node.create': () => ({ revision: 7, node: running, pushed, warnings }) },
      nodeGets: [{ ...running, id: who.nodeId, kind: 'agent' }],
    })
    expect(await run(['terminal', 'run', 'npm test'], f.io)).toBe(0)
    expect(JSON.parse(f.out())).toMatchObject({ pushed, warnings })
  })

  it('titles the terminal after its command unless --title is given', async () => {
    const f = fixture({
      handlers: { 'node.create': () => ({ revision: 7, node: running }) },
      nodeGets: [{ ...running, id: who.nodeId, kind: 'agent' }],
    })
    const command = `npm test\n${'x'.repeat(60)}`
    expect(await run(['terminal', 'run', `  ${command}`], f.io)).toBe(0)
    expect(f.requests.find(r => r.id === 'node.create')?.payload).toMatchObject({
      title: 'npm test',
      data: { command: `  ${command}` },
    })
    const long = fixture({
      handlers: { 'node.create': () => ({ revision: 7, node: running }) },
      nodeGets: [{ ...running, id: who.nodeId, kind: 'agent' }],
    })
    expect(await run(['terminal', 'run', `echo ${'y'.repeat(60)}`], long.io)).toBe(0)
    const created = long.requests.find(r => r.id === 'node.create')
    const title = (created?.payload as { title: string } | undefined)?.title ?? ''
    expect(title).toBe(`echo ${'y'.repeat(34)}…`)
    expect(Array.from(title)).toHaveLength(40)
  })

  it('prints only the node ID with -q', async () => {
    const f = fixture({
      handlers: { 'node.create': () => ({ revision: 7, node: running }) },
      nodeGets: [{ ...running, id: who.nodeId, kind: 'agent' }],
    })
    expect(await run(['terminal', 'run', 'npm test', '-q'], f.io)).toBe(0)
    expect(f.out()).toBe(`${ID}\n`)
  })

  it('waits for the exit, returns the output tail and exits 1 for a nonzero exit code', async () => {
    const f = fixture({
      handlers: {
        'node.create': () => ({ revision: 7, node: running }),
        'session.presentationSnapshot': () => snapshot('$ npm test\r\n1 failing\r\n'),
      },
      nodeGets: [{ ...running, id: who.nodeId, kind: 'agent' }, running, exited(3)],
    })
    expect(await run(['terminal', 'run', 'npm test', '--wait'], f.io)).toBe(1)
    expect(JSON.parse(f.out())).toMatchObject({
      state: 'exited',
      exitCode: 3,
      endedAt: ENDED,
      outputTail: ['$ npm test', '1 failing'],
    })
  })

  it('fails with exit 5 before creating anything on a Worker without terminal run records', async () => {
    const f = fixture({ nodeGets: [{ ...running, id: who.nodeId, kind: 'agent' }] })
    f.values['system.operations'] = { operations: [{ id: 'node.create' }] }
    expect(await run(['terminal', 'run', 'npm test', '-o', 'json'], f.io)).toBe(5)
    expect(f.calls('node.create')).toBe(0)
  })

  it('rejects a blank command, --timeout without --wait or --until, and an invalid --until', async () => {
    expect(await run(['terminal', 'run', ' '], fixture({}).io)).toBe(2)
    expect(await run(['terminal', 'run', 'ls', '--timeout', '5s'], fixture({}).io)).toBe(2)
    expect(await run(['terminal', 'run', 'ls', '--until', 'output:('], fixture({}).io)).toBe(2)
    expect(await run(['terminal', 'run', 'ls', '--until', 'idle'], fixture({}).io)).toBe(2)
  })

  it('--until output returns the first matching line since the command started', async () => {
    const f = fixture({
      handlers: {
        'node.create': () => ({ revision: 7, node: running }),
        // The line is already on screen at the first read: the command just printed it.
        'session.presentationSnapshot': () => snapshot('$ npm run dev\r\nListening on 3000\r\n'),
      },
      nodeGets: [{ ...running, id: who.nodeId, kind: 'agent' }, running],
    })
    expect(
      await run(['terminal', 'run', 'npm run dev', '--until', 'output:Listening on'], f.io),
    ).toBe(0)
    expect(JSON.parse(f.out())).toEqual({
      changed: true,
      revision: 7,
      node: { id: ID, title: 'Tests', projectId: who.projectId, spaceId: who.spaceId },
      sessionId: 'session-1',
      state: 'running',
      exitCode: null,
      startedAt: STARTED,
      endedAt: null,
      command: 'npm test',
      matched: 'Listening on 3000',
      // The lines printed up to the match: no second read needed.
      outputTail: ['$ npm run dev', 'Listening on 3000'],
      cwd: null,
      pushed: [],
      warnings: [],
    })
    expect(f.calls('session.stopNode') + f.calls('terminal.send')).toBe(0)
  })

  it('--until output reports matched: null and exits 1 when the command ends first', async () => {
    const f = fixture({
      handlers: {
        'node.create': () => ({ revision: 7, node: running }),
        'session.presentationSnapshot': () => snapshot('$ npm run dev\r\nError: port in use\r\n'),
      },
      nodeGets: [{ ...running, id: who.nodeId, kind: 'agent' }, exited(1)],
    })
    expect(await run(['terminal', 'run', 'npm run dev', '--until', 'output:Listening'], f.io)).toBe(
      1,
    )
    expect(JSON.parse(f.out())).toMatchObject({
      state: 'exited',
      exitCode: 1,
      matched: null,
      outputTail: ['$ npm run dev', 'Error: port in use'],
    })
  })

  it('--until output times out with exit 124 and the resume command, the terminal left running', async () => {
    const f = fixture({
      handlers: {
        'node.create': () => ({ revision: 7, node: running }),
        'session.presentationSnapshot': () => snapshot('$ npm run dev\r\n'),
      },
      nodeGets: [{ ...running, id: who.nodeId, kind: 'agent' }, running],
    })
    expect(
      await run(
        ['terminal', 'run', 'npm run dev', '--until', 'output:ready', '--timeout', '300ms'],
        f.io,
      ),
    ).toBe(124)
    expect(f.out()).toBe('')
    expect(f.error()).toMatchObject({
      code: 'terminal.wait_timeout',
      next: [`opencove terminal wait --node ${ID} --until output:ready`],
    })
    expect(f.calls('session.stopNode')).toBe(0)
  })
})

describe('terminal wait', () => {
  it('ends a wait interrupted by a Worker restart with an unknown outcome instead of hanging', async () => {
    const f = fixture({
      nodeGets: [
        running,
        running,
        'unreachable',
        'unreachable',
        terminalNode({ state: 'unknown' }),
      ],
    })
    expect(await run(['terminal', 'wait', '--node', ID], f.io)).toBe(1)
    expect(JSON.parse(f.out())).toMatchObject({ state: 'unknown', reason: 'session_not_observed' })
  })

  it('a terminal that ended is quiet; the exit code follows the command', async () => {
    const screen = { 'session.presentationSnapshot': () => snapshot('done\r\n') }
    const ok = fixture({ nodeGets: [exited(0)], handlers: screen })
    expect(await run(['terminal', 'wait', '--node', ID, '--until', 'quiet:2s'], ok.io)).toBe(0)
    expect(JSON.parse(ok.out())).toMatchObject({ state: 'exited', quiet: true, matched: null })
    expect(ok.err()).toBe('')
    const failed = fixture({ nodeGets: [exited(3)], handlers: screen })
    expect(await run(['terminal', 'wait', '--node', ID, '--until', 'quiet:2s'], failed.io)).toBe(1)
    expect(JSON.parse(failed.out())).toMatchObject({ quiet: true, exitCode: 3 })
    expect(failed.err()).toContain('"npm test" ran to its end and exited 3;')
    // An output wait that ended without a match says the same.
    const output = fixture({ nodeGets: [exited(3)], handlers: screen })
    expect(await run(['terminal', 'wait', '--node', ID, '--until', 'output:nope'], output.io)).toBe(
      1,
    )
    expect(output.err()).toContain('ran to its end and exited 3; opencove exits 1 to report that.')
  })

  it('ends as unknown when the terminal now holds another session', async () => {
    const replaced = terminalNode({ sessionId: 'session-2' }, { sessionId: 'session-2' })
    const f = fixture({ nodeGets: [running, running, replaced] })
    expect(await run(['terminal', 'wait', '--node', ID], f.io)).toBe(1)
    expect(JSON.parse(f.out())).toMatchObject({ state: 'unknown', reason: 'session_replaced' })
  })

  it('times out with exit 124, leaves the terminal running and says how to keep waiting', async () => {
    const f = fixture({ nodeGets: [running] })
    expect(
      await run(['terminal', 'wait', '--node', ID, '--timeout', '300ms', '-o', 'json'], f.io),
    ).toBe(124)
    expect(f.error()).toMatchObject({
      code: 'terminal.wait_timeout',
      hint: `Keep waiting: opencove terminal wait --node ${ID}`,
      next: [`opencove terminal wait --node ${ID}`],
    })
    expect(f.calls('terminal.send') + f.calls('session.stopNode')).toBe(0)
  })

  it('returns the first rendered line matching --until output', async () => {
    const f = fixture({
      nodeGets: [running],
      handlers: {
        'session.presentationSnapshot': (_payload, call) =>
          snapshot(call === 0 ? 'booting\r\n' : 'booting\r\nListening on 3000\r\n'),
      },
    })
    expect(
      await run(['terminal', 'wait', '--node', ID, '--until', 'output:Listening on \\d+'], f.io),
    ).toBe(0)
    expect(JSON.parse(f.out())).toMatchObject({ state: 'running', matched: 'Listening on 3000' })
  })

  it('searches the whole output of a terminal that had already exited when the wait started', async () => {
    const f = fixture({
      nodeGets: [exited(0)],
      handlers: {
        'session.presentationSnapshot': () => snapshot('$ build\r\nready\r\ndone\r\n'),
      },
    })
    expect(await run(['terminal', 'wait', '--node', ID, '--until', 'output:ready'], f.io)).toBe(0)
    expect(JSON.parse(f.out())).toMatchObject({ state: 'exited', exitCode: 0, matched: 'ready' })

    const missing = fixture({
      nodeGets: [exited(0)],
      handlers: { 'session.presentationSnapshot': () => snapshot('$ build\r\ndone\r\n') },
    })
    expect(
      await run(['terminal', 'wait', '--node', ID, '--until', 'output:ready'], missing.io),
    ).toBe(1)
    expect(JSON.parse(missing.out())).toMatchObject({
      state: 'exited',
      exitCode: 0,
      matched: null,
      outputTail: ['$ build', 'done'],
    })
  })

  it('matches a line printed before the wait began and says so on stderr', async () => {
    const f = fixture({
      nodeGets: [running],
      handlers: {
        'session.presentationSnapshot': () => snapshot('$ npm run dev\r\nListening on 3000\r\n'),
      },
    })
    let stderr = ''
    f.io.stderr = { write: (text: string) => void (stderr += text) }
    expect(await run(['terminal', 'wait', '--node', ID, '--until', 'output:Listening'], f.io)).toBe(
      0,
    )
    expect(JSON.parse(f.out())).toMatchObject({
      matched: 'Listening on 3000',
      alreadyPrinted: true,
    })
    expect(stderr).toBe('Matched a line printed before this wait began.\n')
  })

  it('--after counts only later lines, and its timeout continues from the lines it read', async () => {
    const f = fixture({
      nodeGets: [running],
      handlers: {
        'session.presentationSnapshot': () => snapshot('Listening on 3000\r\nstopped\r\n'),
      },
    })
    const cursor = cursorOfForTests(['Listening on 3000'])
    const argv = [
      'terminal',
      'wait',
      '--node',
      ID,
      '--until',
      'output:Listening',
      '--after',
      cursor,
    ]
    expect(await run([...argv, '--timeout', '300ms', '-o', 'json'], f.io)).toBe(124)
    const later = cursorOfForTests(['Listening on 3000', 'stopped'])
    expect(f.error()).toMatchObject({
      code: 'terminal.wait_timeout',
      message: expect.stringContaining('No line matched Listening.'),
      next: [`opencove terminal wait --node ${ID} --until output:Listening --after ${later}`],
      details: { outputTail: ['Listening on 3000', 'stopped'] },
    })
  })

  it('refuses an unreadable --after cursor and --after without an output wait', async () => {
    expect(
      await run(
        ['terminal', 'wait', '--node', ID, '--until', 'output:x', '--after', 'line 3'],
        fixture({}).io,
      ),
    ).toBe(2)
    expect(
      await run(['terminal', 'wait', '--node', ID, '--after', '3-0000abcd'], fixture({}).io),
    ).toBe(2)
  })

  it('rejects an invalid --until', async () => {
    expect(
      await run(['terminal', 'wait', '--node', ID, '--until', 'output:('], fixture({}).io),
    ).toBe(2)
    expect(await run(['terminal', 'wait', '--node', ID, '--until', 'idle'], fixture({}).io)).toBe(2)
  })

  it('refuses an agent window with a pointer to agent commands', async () => {
    const f = fixture({ nodeGets: [{ ...running, kind: 'agent', terminal: undefined }] })
    expect(await run(['terminal', 'get', '--node', ID, '-o', 'json'], f.io)).toBe(1)
    expect(f.error().hint).toContain('agent get')
    expect(f.error().next).toEqual(['opencove terminal list', `opencove node get --node ${ID}`])
  })
})

describe('terminal list, get and read', () => {
  it('filters by state and flattens each terminal', async () => {
    const f = fixture({
      handlers: {
        'node.list': () => ({
          projectId: who.projectId,
          spaceId: null,
          nodes: [running, { ...exited(0), id: 'other', title: 'Build' }],
        }),
      },
    })
    expect(await run(['terminal', 'list', '--state', 'exited'], f.io)).toBe(0)
    expect(f.requests.find(r => r.id === 'node.list')?.payload).toMatchObject({ kind: 'terminal' })
    expect(JSON.parse(f.out())).toEqual({
      scope: expect.objectContaining({ space: null }),
      elsewhere: 0,
      terminals: [
        {
          id: 'other',
          title: 'Build',
          space: 'Main',
          state: 'exited',
          exitCode: 0,
          command: 'npm test',
        },
      ],
    })
  })

  it('--spawned-by lists the terminals that node started, across its project', async () => {
    const mine = { ...exited(0), id: 'mine', title: 'Build', spawnedBy: who.nodeId }
    const f = fixture({
      handlers: {
        'node.list': () => ({ projectId: who.projectId, spaceId: null, nodes: [mine] }),
      },
    })
    expect(await run(['terminal', 'list', '--spawned-by', '@self'], f.io)).toBe(0)
    expect(f.requests.find(r => r.id === 'node.list')?.payload).toEqual({
      kind: 'terminal',
      projectId: who.projectId,
      spawnedByNodeId: who.nodeId,
    })
    expect(JSON.parse(f.out()).terminals.map((row: { id: string }) => row.id)).toEqual(['mine'])
    const g = fixture({
      handlers: {
        'node.list': () => ({ projectId: who.projectId, spaceId: null, nodes: [mine] }),
      },
    })
    expect(await run(['terminal', 'list', '--fields', 'id,spawnedBy'], g.io)).toBe(0)
    expect(JSON.parse(g.out()).terminals).toEqual([{ id: 'mine', spawnedBy: who.nodeId }])
  })

  it('reports exit 5 when the Worker lists terminals without run state', async () => {
    const f = fixture({
      handlers: { 'node.list': () => ({ nodes: [{ ...running, terminal: undefined }] }) },
    })
    expect(await run(['terminal', 'list', '-o', 'json'], f.io)).toBe(5)
  })

  it('says when --lines asked for more than there is', async () => {
    const screen = { 'session.presentationSnapshot': () => snapshot('hello\r\n') }
    const history = fixture({ nodeGets: [running], handlers: screen })
    expect(
      await run(['terminal', 'read', '--node', ID, '--scrollback', '--lines', '50'], history.io),
    ).toBe(0)
    expect(history.err()).toBe('That is all the terminal holds: 1 line.\n')
    const visible = fixture({ nodeGets: [running], handlers: screen })
    expect(await run(['terminal', 'read', '--node', ID, '--lines', '50'], visible.io)).toBe(0)
    expect(visible.err()).toBe('That is the whole screen: 1 line.\n')
    const plain = fixture({ nodeGets: [running], handlers: screen })
    expect(await run(['terminal', 'read', '--node', ID], plain.io)).toBe(0)
    expect(plain.err()).toBe('')
  })

  it('reads saved output when the Worker no longer holds the session', async () => {
    const f = fixture({
      nodeGets: [exited(0)],
      handlers: {
        'session.presentationSnapshot': () =>
          failure(200, { code: 'session.not_found', debugMessage: 'Unknown session' }),
        'sync.readNodeScrollback': () => 'hello\r\nworld\r\n',
      },
    })
    expect(await run(['terminal', 'read', '--node', ID], f.io)).toBe(0)
    expect(JSON.parse(f.out())).toEqual({
      nodeId: ID,
      sessionId: 'session-1',
      state: 'exited',
      exitCode: 0,
      command: 'npm test',
      source: 'saved',
      lines: ['hello', 'world'],
    })
  })
})

describe('terminal send', () => {
  it('maps keys to terminal input', async () => {
    const f = fixture({
      handlers: {
        'terminal.send': payload => ({
          nodeId: payload.nodeId,
          sessionId: 'session-1',
          accepted: true,
        }),
      },
      nodeGets: [running],
    })
    expect(
      await run(['terminal', 'send', '--node', ID, '--keys', 'ctrl-c,up', '--keys', 'enter'], f.io),
    ).toBe(0)
    expect(f.requests.find(r => r.id === 'terminal.send')?.payload).toEqual({
      nodeId: ID,
      data: '\x03\x1b[A\r',
    })
    expect(JSON.parse(f.out())).toEqual({
      changed: true,
      nodeId: ID,
      sessionId: 'session-1',
      bytes: 5,
      warnings: [],
    })
  })

  it('appends Enter to --text only with --enter', async () => {
    const f = fixture({
      handlers: { 'terminal.send': payload => ({ nodeId: payload.nodeId, sessionId: 's' }) },
      nodeGets: [running],
    })
    expect(await run(['terminal', 'send', '--node', ID, '--text', 'ls', '--enter'], f.io)).toBe(0)
    expect(f.requests.find(r => r.id === 'terminal.send')?.payload.data).toBe('ls\r')
  })

  it('presents a lineage refusal as the Worker states it: a fact as hint, no other action', async () => {
    const details = grantTargetRefusalDetails('type_terminal', 'terminal.send', {
      refusal: 'not_created_by_caller',
    })
    const f = fixture({
      nodeGets: [running],
      handlers: {
        'terminal.send': () => failure(200, { code: 'common.forbidden', details }),
      },
    })
    expect(await run(['terminal', 'send', '--node', ID, '--text', 'x', '-o', 'json'], f.io)).toBe(4)
    expect(f.error().message).toBe(details.message)
    expect(f.error().message).toMatch(/Nothing was changed\.$/)
    expect(f.error().hint).toBe('Terminals you start accept your input.')
    expect(f.error().next).toBeUndefined()
  })

  it('points to agent prompt when the terminal runs an agent', async () => {
    const f = fixture({
      nodeGets: [running],
      handlers: {
        'terminal.send': () =>
          failure(200, {
            code: 'node.unsupported_operation',
            debugMessage: 'This terminal is running an agent.',
            details: {
              reason: 'hosts_agent',
              refusal: 'hosts_agent',
              message: 'This terminal is running an agent.',
            },
          }),
      },
    })
    expect(await run(['terminal', 'send', '--node', ID, '--text', 'x', '-o', 'json'], f.io)).toBe(1)
    expect(f.error().hint).toContain('agent prompt')
    expect(f.error().next).toEqual([`opencove agent get --node ${ID}`])
  })

  it('--until reads the screen before typing: only a line printed after the send matches', async () => {
    const f = fixture({
      nodeGets: [running],
      handlers: {
        'terminal.send': payload => ({ nodeId: payload.nodeId, sessionId: 'session-1' }),
        'session.presentationSnapshot': (_payload, call) =>
          snapshot(
            [
              'Tests 1 passed\r\n',
              'Tests 1 passed\r\npnpm test\r\n',
              'Tests 1 passed\r\npnpm test\r\nTests 2 passed\r\n',
            ][Math.min(call, 2)],
          ),
      },
    })
    const argv = ['terminal', 'send', '--node', ID, '--text', 'pnpm test', '--enter']
    expect(await run([...argv, '--until', 'output:Tests \\d+ passed'], f.io)).toBe(0)
    const ids = f.requests.map(r => r.id)
    expect(ids.indexOf('session.presentationSnapshot')).toBeLessThan(ids.indexOf('terminal.send'))
    expect(JSON.parse(f.out())).toMatchObject({
      changed: true,
      nodeId: ID,
      sessionId: 'session-1',
      bytes: 10,
      warnings: [],
      state: 'running',
      matched: 'Tests 2 passed',
    })
    expect(JSON.parse(f.out())).not.toHaveProperty('alreadyPrinted')
  })

  it('--until times out with 124, says the text was typed and continues after the read lines', async () => {
    const f = fixture({
      nodeGets: [running],
      handlers: {
        'terminal.send': payload => ({ nodeId: payload.nodeId, sessionId: 'session-1' }),
        'session.presentationSnapshot': (_payload, call) =>
          snapshot(call === 0 ? 'Tests 1 passed\r\n' : 'Tests 1 passed\r\npnpm test\r\n'),
      },
    })
    const argv = ['terminal', 'send', '--node', ID, '--text', 'pnpm test', '--enter']
    expect(
      await run([...argv, '--until', 'output:Tests', '--timeout', '300ms', '-o', 'json'], f.io),
    ).toBe(124)
    const cursor = cursorOfForTests(['Tests 1 passed', 'pnpm test'])
    expect(f.error()).toMatchObject({
      code: 'terminal.wait_timeout',
      message: expect.stringContaining('The text was typed; the terminal keeps running.'),
      next: [`opencove terminal wait --node ${ID} --until output:Tests --after ${cursor}`],
    })
    expect(f.calls('terminal.send')).toBe(1)
  })

  it('refuses --until exit and --timeout without --until before sending', async () => {
    const f = fixture({ nodeGets: [running] })
    const argv = ['terminal', 'send', '--node', ID, '--text', 'pnpm test', '--enter']
    expect(await run([...argv, '--until', 'exit', '-o', 'json'], f.io)).toBe(2)
    expect(f.error().message).toContain('would wait for the shell itself')
    expect(f.error().next).toEqual([
      `opencove terminal send --node ${ID} --text 'pnpm test; echo done' --enter --until 'output:^done$'`,
    ])
    expect(await run([...argv, '--timeout', '5s'], f.io)).toBe(2)
    expect(f.calls('terminal.send')).toBe(0)
  })

  it('waits for nothing after a refused send', async () => {
    const f = fixture({
      nodeGets: [running],
      handlers: {
        'terminal.send': () =>
          failure(200, {
            code: 'node.unsupported_operation',
            debugMessage: 'This terminal is running an agent.',
            details: { refusal: 'hosts_agent', message: 'This terminal is running an agent.' },
          }),
        'session.presentationSnapshot': () => snapshot('$\r\n'),
      },
    })
    const argv = ['terminal', 'send', '--node', ID, '--text', 'x', '--until', 'output:x']
    expect(await run([...argv, '-o', 'json'], f.io)).toBe(1)
    expect(f.error().next).toEqual([`opencove agent get --node ${ID}`])
    const ids = f.requests.map(r => r.id)
    expect(ids.slice(ids.indexOf('terminal.send') + 1)).toEqual([])
  })

  it('--until refuses before typing when this Worker keeps no run record for the terminal', async () => {
    const f = fixture({ nodeGets: [{ ...running, terminal: undefined }] })
    const argv = ['terminal', 'send', '--node', ID, '--text', "it's", '--enter']
    expect(await run([...argv, '--until', 'output:done', '-o', 'json'], f.io)).toBe(5)
    expect(f.error()).toMatchObject({
      code: 'cli.unsupported',
      message: expect.stringContaining('Nothing was typed.'),
      next: [`opencove terminal send --node ${ID} --text "it's" --enter`],
      retryable: false,
    })
    expect(f.calls('terminal.send')).toBe(0)
    const keys = fixture({ nodeGets: [{ ...running, terminal: undefined }] })
    const pressed = ['terminal', 'send', '--node', ID, '--keys', 'up,enter', '--until', 'output:x']
    expect(await run([...pressed, '-o', 'json'], keys.io)).toBe(5)
    expect(keys.error().next).toEqual([`opencove terminal send --node ${ID} --keys up,enter`])
    expect(keys.calls('terminal.send')).toBe(0)
  })

  it('a timed-out wait after typing is not retryable; the wait it names is', async () => {
    const f = fixture({
      nodeGets: [running],
      handlers: {
        'terminal.send': payload => ({ nodeId: payload.nodeId, sessionId: 'session-1' }),
        'session.presentationSnapshot': () => snapshot('$ \r\n'),
      },
    })
    const argv = ['terminal', 'send', '--node', ID, '--text', 'pnpm test', '--enter']
    expect(
      await run([...argv, '--until', 'output:Tests', '--timeout', '300ms', '-o', 'json'], f.io),
    ).toBe(124)
    expect(f.error()).toMatchObject({ code: 'terminal.wait_timeout', retryable: false })
    const wait = fixture({ nodeGets: [running] })
    expect(
      await run(['terminal', 'wait', '--node', ID, '--timeout', '300ms', '-o', 'json'], wait.io),
    ).toBe(124)
    expect(wait.error()).toMatchObject({ code: 'terminal.wait_timeout', retryable: true })
  })

  it('rejects unknown keys and missing input before sending', async () => {
    const f = fixture({ nodeGets: [running] })
    expect(await run(['terminal', 'send', '--node', ID, '--keys', 'hyper'], f.io)).toBe(2)
    expect(await run(['terminal', 'send', '--node', ID], f.io)).toBe(2)
    expect(f.calls('terminal.send')).toBe(0)
  })
})

describe('terminal stop', () => {
  it('is a no-op on a terminal that already exited', async () => {
    const f = fixture({ nodeGets: [exited(0)] })
    expect(await run(['terminal', 'stop', '--node', ID], f.io)).toBe(0)
    expect(JSON.parse(f.out())).toMatchObject({ changed: false, state: 'exited' })
    expect(f.calls('session.stopNode')).toBe(0)
  })

  it('stops the bound session and keeps the window', async () => {
    const f = fixture({ nodeGets: [running, running, exited(129)] })
    expect(await run(['terminal', 'stop', '--node', ID], f.io)).toBe(0)
    expect(f.requests.find(r => r.id === 'session.stopNode')?.payload).toEqual({
      nodeId: ID,
      sessionId: 'session-1',
    })
    expect(JSON.parse(f.out())).toMatchObject({ changed: true, state: 'exited', exitCode: 129 })
    expect(f.calls('node.delete')).toBe(0)
  })
})
