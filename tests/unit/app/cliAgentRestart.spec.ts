// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { CONTROL_SURFACE_OPERATIONS } from '../../../src/shared/contracts/controlSurface/operations'
import { identityFixture, node } from './cliIdentity.helpers'

const agent = { ...node, id: 'node-agent-1', kind: 'agent', title: 'Reviewer' }

function restartFixture(options: {
  reload?: Record<string, unknown>
  reloadError?: Record<string, unknown>
  rebinds?: boolean
}) {
  const f = identityFixture()
  f.values['node.list'] = { nodes: [agent] }
  let reloaded = false
  const original = f.io.fetch
  f.io.fetch = async (url, init) => {
    const request = init?.body ? JSON.parse(String(init.body)) : null
    if (request?.id === 'node.get') {
      f.requests.push(request)
      const sessionId = reloaded && options.rebinds !== false ? 'session-new' : 'session-old'
      return new Response(JSON.stringify({ ok: true, value: { node: { ...agent, sessionId } } }))
    }
    if (request?.id === 'agent.reload') {
      f.requests.push(request)
      reloaded = true
      return new Response(
        JSON.stringify(
          options.reloadError
            ? { ok: false, error: options.reloadError }
            : {
                ok: true,
                value: {
                  nodeId: agent.id,
                  projectId: agent.projectId,
                  previousSessionId: 'session-old',
                  requestId: 'request-1',
                  accepted: true,
                  completed: true,
                  ok: true,
                  ...options.reload,
                },
              },
        ),
      )
    }
    return original(url, init)
  }
  const reloads = () => f.requests.filter(r => r.id === 'agent.reload')
  return { ...f, reloads }
}

it('returns after the node is bound to a new session', async () => {
  const f = restartFixture({})
  expect(await run(['agent', 'restart', '--node', agent.id], f.io)).toBe(0)
  expect(JSON.parse(f.out())).toEqual({
    changed: true,
    nodeId: agent.id,
    previousSessionId: 'session-old',
    sessionId: 'session-new',
    warnings: [],
  })
  expect(f.reloads()).toEqual([
    // No --timeout: the Worker's default (30s) applies, so an older Worker is not sent the field.
    expect.objectContaining({ kind: 'command', payload: { nodeId: agent.id } }),
  ])
})

it('asks the Worker to wait at most 60s for the window, however long --timeout is', async () => {
  const f = restartFixture({})
  expect(await run(['agent', 'restart', '--node', agent.id, '--timeout', '5m'], f.io)).toBe(0)
  expect(f.reloads()).toEqual([
    expect.objectContaining({ payload: { nodeId: agent.id, timeoutMs: 60_000 } }),
  ])
})

it('fails with exit 1 and the window message when the restart failed', async () => {
  const f = restartFixture({
    reload: { completed: true, ok: false, message: 'The resume session is missing' },
    rebinds: false,
  })
  expect(await run(['agent', 'restart', '--node', agent.id], f.io)).toBe(1)
  expect(f.out()).toBe('')
  expect(f.error()).toMatchObject({
    code: 'agent.restart_failed',
    message:
      'The agent did not restart: The resume session is missing. The agent node shows the failure.',
    hint: expect.stringContaining('Reload session'),
    next: [`opencove node get --node ${agent.id}`],
    details: { reason: 'reload_failed', nodeId: agent.id },
  })
  // A definite failure is reported at once, never as a timeout.
  expect(f.requests.at(-1)).toMatchObject({ id: 'agent.reload' })
})

it('passes the Worker refusal next and debug message through', async () => {
  const f = restartFixture({
    reloadError: {
      code: 'common.forbidden',
      debugMessage: 'not yours',
      details: { reason: 'not_created_by_caller', nodeId: agent.id, next: ['opencove tree'] },
    },
  })
  expect(await run(['agent', 'restart', '--node', agent.id], f.io)).toBe(4)
  expect(f.error()).toMatchObject({ code: 'common.forbidden', next: ['opencove tree'] })
})

it('fails with restart_unavailable when no window claimed the request', async () => {
  const f = restartFixture({ reload: { accepted: false } })
  expect(await run(['agent', 'restart', '--node', agent.id], f.io)).toBe(1)
  expect(f.out()).toBe('')
  expect(f.error()).toMatchObject({
    code: 'agent.restart_unavailable',
    message:
      "Restarting needs the OpenCove window that shows this agent. Ask the user to click Reload session in the agent's header. Nothing was changed.",
    details: { reason: 'no_window', nodeId: agent.id },
  })
})

it('times out without repeating the restart and says not to repeat it', async () => {
  const f = restartFixture({ reload: { completed: false, ok: false }, rebinds: false })
  expect(await run(['agent', 'restart', '--node', agent.id, '--timeout', '1s'], f.io)).toBe(124)
  expect(f.reloads()).toHaveLength(1)
  expect(f.error()).toMatchObject({
    code: 'agent.restart_unconfirmed',
    message: expect.stringContaining('Do not repeat agent restart'),
    next: [`opencove node get --node ${agent.id} --fields sessionId`],
    details: { reason: 'rebind_timeout', previousSessionId: 'session-old' },
  })
})

it('refuses the caller itself unless --including-self is passed', async () => {
  const f = restartFixture({
    reloadError: {
      code: 'common.invalid_input',
      debugMessage: 'own agent',
      details: { reason: 'including_self_required', nodeId: agent.id },
    },
  })
  expect(await run(['agent', 'restart', '--node', agent.id], f.io)).toBe(2)
  expect(f.error()).toMatchObject({
    code: 'common.invalid_input',
    message: expect.stringContaining('Nothing was changed.'),
    hint: expect.stringContaining('--including-self'),
  })
  const allowed = restartFixture({})
  expect(await run(['agent', 'restart', '--node', agent.id, '--including-self'], allowed.io)).toBe(
    0,
  )
  expect(allowed.reloads()[0]).toMatchObject({
    payload: { nodeId: agent.id, includingSelf: true },
  })
})

it('fails with exit 5 before any request on a Worker without agent.reload', async () => {
  const f = restartFixture({})
  f.values['system.operations'] = {
    operations: CONTROL_SURFACE_OPERATIONS.filter(({ id }) => id !== 'agent.reload').map(
      ({ id }) => ({ id }),
    ),
  }
  expect(await run(['agent', 'restart', '--node', agent.id], f.io)).toBe(5)
  expect(f.reloads()).toHaveLength(0)
})
