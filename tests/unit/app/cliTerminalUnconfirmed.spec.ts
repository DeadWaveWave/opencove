// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { COMMAND_OUTCOME_UNKNOWN_HINT } from '../../../src/app/cli/core/transport'
import { run } from '../../../src/app/cli/core/run'
import { who } from './cliIdentity.helpers'
import { NEW, OLD, OLD_FRAME, failure, fixture, terminalNode } from './cliTerminalRestart.helpers'

const lostBehindHome = { outcome: 'unknown', lostAnswer: 'home_to_worker' }

describe('terminal run whose start got no answer', () => {
  const start = (answer: () => unknown) => fixture({ handlers: { 'node.create': answer } })
  const unanswered = () =>
    failure(200, {
      code: 'worker.unavailable',
      debugMessage: 'TypeError: fetch failed',
      details: lostBehindHome,
    })

  it('from the other Worker: the command may run, and the lists come first', async () => {
    const f = start(unanswered)
    expect(await run(['terminal', 'run', 'npm run deploy', '-o', 'json'], f.io)).toBe(1)
    expect(f.requests.filter(r => r.id === 'node.create')).toHaveLength(1)
    expect(f.error()).toEqual({
      code: 'worker.unavailable',
      retryable: false,
      message:
        'The other Worker was asked to start the command and gave no answer: it is not known whether it started.',
      hint: 'Read the terminals before running the command again. What started only on the other Worker has no window here: when none is listed, look on that machine whether "npm run deploy" runs.',
      details: { ...lostBehindHome, space: { kind: 'spaceId', spaceId: who.spaceId } },
      next: [`opencove terminal list --space ${who.spaceId}`],
    })
  })

  it('on the root canvas: the list of the project', async () => {
    const f = start(unanswered)
    const args = ['terminal', 'run', 'ls', '--root-canvas', '--project', who.projectId]
    expect(await run([...args, '-o', 'json'], f.io)).toBe(1)
    expect(f.error().next).toEqual([`opencove terminal list --project ${who.projectId}`])
  })

  it('from Home: the general hint, and the same list', async () => {
    const f = start(() => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })
    })
    expect(await run(['terminal', 'run', 'ls', '-o', 'json'], f.io)).toBe(3)
    expect(f.error()).toMatchObject({
      code: 'context.unreachable',
      hint: COMMAND_OUTCOME_UNKNOWN_HINT,
      details: { outcome: 'unknown', lostAnswer: 'cli_to_home' },
      next: [`opencove terminal list --space ${who.spaceId}`],
    })
  })

  it('that was refused by the other Worker: an answer, reported as before', async () => {
    const f = start(() => failure(200, { code: 'terminal.spawn_failed', debugMessage: 'no pty' }))
    expect(await run(['terminal', 'run', 'ls', '-o', 'json'], f.io)).toBe(1)
    expect(f.error()).toMatchObject({ code: 'terminal.spawn_failed', message: 'no pty' })
    expect(f.error()).not.toHaveProperty('details.outcome')
  })
})

describe('terminal stop that the other Worker did not confirm', () => {
  it.each([
    ['its answer was lost', lostBehindHome],
    ['it was not reached', {}],
  ])('%s: not reported as stopped while the terminal runs', async (_name, mark) => {
    const f = fixture({
      handlers: {
        'session.stopNode': () => ({ stopped: false, session: 'stop_failed', ...mark }),
      },
    })
    expect(await run(['terminal', 'stop', '--node', OLD, '-o', 'json'], f.io)).toBe(1)
    expect(f.out()).toBe('')
    expect(f.error()).toEqual({
      code: 'terminal.kill_failed',
      retryable: false,
      message: `The other Worker did not confirm that it stopped ${OLD}: the terminal may still run.`,
      hint: 'Read the terminal before stopping it again.',
      details: { reason: 'stop_not_confirmed', nodeId: OLD, ...mark },
      next: [`opencove terminal get --node ${OLD}`],
    })
  })

  it('is not reported as stopped when the terminal cannot be read afterwards', async () => {
    let stopped = false
    const f = fixture({
      handlers: {
        'session.stopNode': () => {
          stopped = true
          return { stopped: false, session: 'stop_failed', ...lostBehindHome }
        },
        'node.get': () =>
          stopped
            ? failure(500, { code: 'common.unexpected' })
            : { node: terminalNode(OLD, OLD_FRAME, {}) },
      },
    })
    expect(await run(['terminal', 'stop', '--node', OLD, '-o', 'json'], f.io)).toBe(1)
    expect(f.error()).toMatchObject({ code: 'terminal.kill_failed', details: lostBehindHome })
  })

  it('is the failed row of that terminal among several, and the others are stopped', async () => {
    const f = fixture({
      handlers: {
        'session.stopNode': ({ nodeId }) => {
          f.world.stopped ||= nodeId === OLD
          return nodeId === OLD
            ? { ok: true }
            : { stopped: false, session: 'stop_failed', ...lostBehindHome }
        },
      },
    })
    f.world.created = true
    const argv = ['terminal', 'stop', '--node', NEW, '--node', OLD, '-o', 'json']
    expect(await run(argv, f.io)).toBe(1)
    const { changed, failed, results } = JSON.parse(f.out())
    expect({ changed, failed }).toEqual({ changed: 1, failed: 1 })
    expect(results).toMatchObject([
      {
        target: NEW,
        ok: false,
        changed: false,
        error: { code: 'terminal.kill_failed', reason: 'stop_not_confirmed' },
      },
      { target: OLD, ok: true, changed: true },
    ])
  })

  it('is a stop when the terminal is seen to have ended', async () => {
    const f = fixture({
      handlers: {
        'session.stopNode': () => {
          f.world.stopped = true
          return { stopped: false, session: 'stop_failed', ...lostBehindHome }
        },
      },
    })
    expect(await run(['terminal', 'stop', '--node', OLD, '-o', 'json'], f.io)).toBe(0)
    expect(JSON.parse(f.out())).toMatchObject({ changed: true, stopped: true, state: 'exited' })
  })
})
