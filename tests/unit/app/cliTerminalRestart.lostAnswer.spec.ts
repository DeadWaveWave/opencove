// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { who } from './cliIdentity.helpers'
import { NEAR_FRAME, NEW, OLD, failure, fixture, terminalNode } from './cliTerminalRestart.helpers'

/** A request that reached the Worker (or not) and whose answer never came back. */
const reset = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })

/**
 * A Worker that keeps the replacement record as the real one does: the first creation with an
 * attempt starts the command; the same attempt asked again gets that terminal back, marked
 * `repeated`, and starts nothing. `lose(n)` drops the answer of the n-th creation request after
 * the Worker applied it; `drop(n)` loses the n-th request before it arrives.
 */
function restartWorker(options: { lose?: number[]; drop?: number[] } = {}) {
  let starts = 0
  let calls = 0
  let attempt: string | undefined
  const f = fixture({
    handlers: {
      'node.create': payload => {
        calls += 1
        if (options.drop?.includes(calls)) {
          throw reset()
        }
        const node = terminalNode(NEW, NEAR_FRAME, {})
        const answer = { revision: 8, projectId: who.projectId, spaceId: who.spaceId, node }
        if (f.world.created) {
          if (payload.attemptId !== attempt) {
            return failure(400, {
              code: 'node.unsupported_operation',
              details: { reason: 'already_replaced', nodeId: OLD, replacedBy: NEW },
            })
          }
          return { ...answer, pushed: [], repeated: true }
        }
        f.world.created = true
        attempt = payload.attemptId as string
        starts += 1
        if (options.lose?.includes(calls)) {
          throw reset()
        }
        return answer
      },
    },
  })
  const creates = () => f.requests.filter(r => r.id === 'node.create').map(r => r.payload)
  return Object.assign(f, { starts: () => starts, creates })
}

afterEach(() => vi.useRealTimers())

describe('terminal restart when the answer to its creation is lost', () => {
  it('asks again with the same attempt and continues with the terminal the first request started', async () => {
    const f = restartWorker({ lose: [1] })
    expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(0)
    expect(f.starts()).toBe(1)
    const [first, again] = f.creates()
    expect(f.creates()).toHaveLength(2)
    expect(again).toEqual(first)
    expect(f.steps()).toEqual([
      'node.delete(dryRun)',
      'session.stopNode',
      'node.create',
      'node.create',
      'node.delete',
      'node.update',
    ])
    expect(JSON.parse(f.out())).toMatchObject({
      changed: true,
      node: { id: NEW },
      replaced: { nodeId: OLD },
    })
    expect(f.err()).toContain(`which took the place of ${OLD}.`)
  })

  it('a first request that timed out before it arrived: asked again, the command starts once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const f = restartWorker()
    const base = f.io.fetch
    let creates = 0
    // The first creation never reaches the Worker: no answer until the request times out.
    f.io.fetch = async (url, init) => {
      const body = init?.body ? JSON.parse(String(init.body)) : null
      if (body?.id === 'node.create' && ++creates === 1) {
        f.requests.push(body)
        return await new Promise<Response>((_resolve, reject) =>
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), {
            once: true,
          }),
        )
      }
      return base(url, init)
    }
    const settled = { code: undefined as number | undefined }
    const pending = run(['terminal', 'restart', OLD, '-o', 'json'], f.io).then(value => {
      settled.code = value
    })
    // Fake time passes until the first creation times out and the restart ends.
    for (let i = 0; i < 200 && settled.code === undefined; i++) {
      await vi.advanceTimersByTimeAsync(500)
    }
    await pending
    expect(settled.code).toBe(0)
    expect(f.starts()).toBe(1)
    expect(f.creates()).toHaveLength(2)
    expect(f.creates()[1]).toEqual(f.creates()[0])
    expect(JSON.parse(f.out())).toMatchObject({ node: { id: NEW } })
  })

  it('a first request lost on the way: asked again, the command starts once', async () => {
    const f = restartWorker({ drop: [1] })
    expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(0)
    expect(f.starts()).toBe(1)
    expect(f.creates()).toHaveLength(2)
    expect(JSON.parse(f.out())).toMatchObject({ node: { id: NEW } })
  })

  it('no answer three times: says it is not known, sends nothing more and offers only a read', async () => {
    const f = restartWorker({ lose: [1], drop: [2, 3] })
    expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(3)
    expect(f.starts()).toBe(1)
    expect(f.creates()).toHaveLength(3)
    const error = f.error()
    expect(error).toMatchObject({
      code: 'context.unreachable',
      retryable: false,
      details: { outcome: 'unknown', replacedNodeId: OLD },
      next: [`opencove terminal list --space ${who.spaceId}`],
    })
    expect(error.message).toBe(
      `OpenCove endpoint http://fixture is unreachable. The Worker did not answer whether it started the new terminal that takes the place of ${OLD}. The old terminal ${OLD} was stopped.`,
    )
    expect(error.hint).toBe(
      `Read the terminals before running the command again: a terminal titled "Dev server" that runs "npm run dev" beside ${OLD} is the one this restart started.`,
    )
    expect(error.message).not.toMatch(/no new terminal was started|started nothing/u)
    expect(JSON.stringify(error.next)).not.toContain('terminal run')
    // Nothing after the creation: the old terminal is neither deleted nor replaced.
    expect(f.steps().slice(-1)).toEqual(['node.create'])
  })

  // Home does not send the attempt on: asked again, the other Worker would run the command twice.
  it.each([
    ['Home names the link', { outcome: 'unknown', lostAnswer: 'home_to_worker' }],
    ['an earlier Home does not', { outcome: 'unknown' }],
  ])(
    'lost behind Home (%s): asked once, and nothing says it did not start',
    async (_n, details) => {
      const f = fixture({
        handlers: {
          'node.create': () =>
            failure(200, {
              code: 'worker.unavailable',
              debugMessage: 'TypeError: fetch failed',
              details,
            }),
        },
      })
      expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(1)
      expect(f.requests.filter(r => r.id === 'node.create')).toHaveLength(1)
      const error = f.error()
      expect(error).toMatchObject({
        code: 'worker.unavailable',
        retryable: false,
        details: { outcome: 'unknown', lostAnswer: 'home_to_worker', replacedNodeId: OLD },
        next: [`opencove terminal list --space ${who.spaceId}`],
      })
      expect(error.message).toBe(
        `The other Worker was asked to start the new terminal that takes the place of ${OLD} and gave no answer: it is not known whether it started. The old terminal ${OLD} was stopped.`,
      )
      expect(error.hint).toBe(
        'Read the terminals before running the command again. What started only on the other Worker has no window here: when none is listed, look on that machine whether "npm run dev" runs.',
      )
      expect(JSON.stringify(error)).not.toMatch(
        /no new terminal was started|terminal run|fetch failed/u,
      )
      // Nothing after the creation: the old terminal is neither deleted nor replaced.
      expect(f.steps().slice(-1)).toEqual(['node.create'])
    },
  )

  it('a stop the other Worker did not confirm, of a terminal that still runs: nothing starts', async () => {
    const f = fixture({
      handlers: {
        'session.stopNode': () => ({
          stopped: false,
          session: 'stop_failed',
          outcome: 'unknown',
          lostAnswer: 'home_to_worker',
        }),
      },
    })
    expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(1)
    expect(f.error()).toMatchObject({
      code: 'terminal.kill_failed',
      message: `The other Worker did not confirm that it stopped ${OLD}: the terminal may still run.`,
      details: { outcome: 'unknown', lostAnswer: 'home_to_worker', nodeId: OLD },
      next: [`opencove terminal get --node ${OLD}`],
    })
    expect(f.steps()).toEqual(['node.delete(dryRun)', 'session.stopNode'])
  })

  it('a stop the other Worker did not confirm, of a terminal that did end: the restart goes on', async () => {
    const f = fixture({
      handlers: {
        'session.stopNode': () => {
          f.world.stopped = true
          return { stopped: false, session: 'stop_failed', outcome: 'unknown' }
        },
      },
    })
    expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(0)
    expect(JSON.parse(f.out())).toMatchObject({ node: { id: NEW }, replaced: { nodeId: OLD } })
  })

  it('an interrupt while the creation is on its way: not asked again, and nothing says it started nothing', async () => {
    const f = restartWorker()
    const stop = new AbortController()
    f.io.signal = stop.signal
    const base = f.io.fetch
    f.io.fetch = async (url, init) => {
      const body = init?.body ? JSON.parse(String(init.body)) : null
      if (body?.id === 'node.create') {
        f.requests.push(body)
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), {
            once: true,
          })
          stop.abort()
        })
      }
      return base(url, init)
    }
    expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(130)
    expect(f.creates()).toHaveLength(1)
    const error = f.error()
    expect(error).toMatchObject({
      code: 'cli.interrupted',
      details: { outcome: 'unknown', replacedNodeId: OLD },
      next: [`opencove terminal list --space ${who.spaceId}`],
    })
    expect(error.message).toBe(
      `Interrupted. The Worker did not answer whether it started the new terminal that takes the place of ${OLD}. The old terminal ${OLD} was stopped.`,
    )
    expect(error.message).not.toMatch(/no new terminal was started|started nothing/u)
    expect(JSON.stringify(error.next)).not.toContain('terminal run')
  })

  it('a refusal after a lost answer does not say that nothing was started', async () => {
    const f = restartWorker({ drop: [1] })
    const handlers = f.io.fetch
    let creates = 0
    f.io.fetch = async (url, init) => {
      const body = init?.body ? JSON.parse(String(init.body)) : null
      if (body?.id === 'node.create' && ++creates === 2) {
        f.requests.push(body)
        return failure(400, { code: 'terminal.spawn_failed', debugMessage: 'no pty' })
      }
      return handlers(url, init)
    }
    expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(1)
    const error = f.error()
    expect(error.code).toBe('terminal.spawn_failed')
    expect(error.message).toContain(
      'an earlier request of this restart got no answer, so it is not known whether it started a terminal.',
    )
    expect(error.message).not.toContain('no new terminal was started')
    expect(error.next).toEqual([`opencove terminal list --space ${who.spaceId}`])
  })

  it('the old terminal gone after a lost answer: the superseded message claims nothing', async () => {
    const f = restartWorker({ drop: [1] })
    const handlers = f.io.fetch
    let creates = 0
    f.io.fetch = async (url, init) => {
      const body = init?.body ? JSON.parse(String(init.body)) : null
      if (body?.id === 'node.create' && ++creates === 2) {
        f.requests.push(body)
        f.world.deleted = true
        return failure(404, {
          code: 'node.not_found',
          details: { nodeId: OLD, reason: 'replaced_node_gone' },
        })
      }
      if (body?.id === 'node.list') {
        f.requests.push(body)
        return new Response(
          JSON.stringify({
            __opencoveControlEnvelope: true,
            ok: true,
            value: { projectId: who.projectId, spaceId: who.spaceId, nodes: [] },
          }),
        )
      }
      return handlers(url, init)
    }
    expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(1)
    const error = f.error()
    expect(error).toMatchObject({ code: 'terminal.restart_superseded' })
    expect(error.message).toContain(
      'it is not known whether this restart started a terminal (an earlier request got no answer).',
    )
    expect(error.message).not.toContain('started nothing')
  })

  it('a real refusal with every request answered keeps its message and its run-again next', async () => {
    const f = fixture({
      handlers: {
        'node.create': () =>
          failure(400, { code: 'common.invalid_input', debugMessage: 'no slot' }),
      },
    })
    expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).not.toBe(0)
    expect(f.error().message).toContain(
      `The old terminal ${OLD} was stopped and is still there; no new terminal was started.`,
    )
    expect(f.error().next).toEqual([
      `opencove terminal run 'npm run dev' --near ${OLD} --title 'Dev server' --shell /bin/sh --profile bash`,
    ])
    expect(f.requests.filter(r => r.id === 'node.create')).toHaveLength(1)
  })

  // This restart's own stop may have been applied: it cannot say that another one came first.
  it('a lost answer to the stop keeps its unknown outcome when the old terminal is gone', async () => {
    const f = fixture({
      handlers: {
        'session.stopNode': () => {
          f.world.deleted = true
          throw reset()
        },
      },
    })
    expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).not.toBe(0)
    expect(f.error()).toMatchObject({
      code: 'context.unreachable',
      details: { outcome: 'unknown' },
    })
    expect(f.steps()).toEqual(['node.delete(dryRun)', 'session.stopNode'])
  })

  it('a lost answer to the delete of the old terminal is not reported as a failed delete', async () => {
    const f = fixture({
      handlers: {
        'node.delete': payload => {
          if (!payload.dryRun) {
            throw reset()
          }
          return {
            changed: 1,
            failed: 0,
            dryRun: true,
            requiresIncludingSelf: false,
            revision: 9,
            results: [{ target: OLD, ok: true, changed: true }],
            warnings: [],
          }
        },
      },
    })
    expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(1)
    const error = f.error()
    expect(error.code).toBe('terminal.restart_incomplete')
    expect(error.message).toContain(
      `Started ${NEW}, but no answer came on whether the old terminal ${OLD} was deleted`,
    )
    expect(error.message).not.toContain('was not deleted')
    expect(error.next).toEqual([`opencove node delete --node ${OLD}`])
  })
})
