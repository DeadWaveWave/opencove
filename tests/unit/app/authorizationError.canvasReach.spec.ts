// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { authorizationError } from '../../../src/app/cli/core/authorizationError'
import {
  canvasUnreachableDetails,
  isCanvasUnreachable,
} from '../../../src/shared/errors/canvasReachError'
import { agentEvents } from '../../../src/app/cli/core/agentEvents'
import { fixture as eventsFixture } from './cliEvents.helpers'
import { identityFixture, who } from './cliIdentity.helpers'

describe('canvas_unreachable', () => {
  it('names the operation, the cause and the next step', () => {
    const details = canvasUnreachableDetails('node.list')
    expect(details).toMatchObject({ reason: 'canvas_unreachable', operationId: 'node.list' })
    expect(details.message).toContain('node.list is not available in this terminal')
    expect(details.message).toContain('another Worker')
    expect(details.hint).toContain('canvasReachable')
    expect(isCanvasUnreachable(details)).toBe(true)
    expect(isCanvasUnreachable({ reason: 'operation_denied' })).toBe(false)
    expect(isCanvasUnreachable(undefined)).toBe(false)
    expect(isCanvasUnreachable('canvas_unreachable')).toBe(false)
  })

  it('exits 4 with the message and hint taken from the details', () => {
    const details = canvasUnreachableDetails('space.list')
    const error = authorizationError(403, { code: 'common.forbidden', details })
    expect(error).toMatchObject({
      code: 'common.forbidden',
      exitCode: 4,
      message: details.message,
      hint: details.hint,
    })
    expect(error?.message).not.toContain('does not permit')
  })

  it('keeps the generic text for a forbidden answer without that reason', () => {
    expect(authorizationError(403, { code: 'common.forbidden' })).toMatchObject({
      exitCode: 4,
      message: 'This credential does not permit the operation.',
    })
  })

  it.each([
    ['node', 'list'],
    ['space', 'list'],
  ])('is what %s %s prints and returns when the Worker refuses', async (...argv) => {
    const f = identityFixture()
    const original = f.io.fetch
    const details = canvasUnreachableDetails(`${argv[0]}.list`)
    f.io.fetch = async (url, init) =>
      ['node.list', 'space.list'].includes(JSON.parse(String(init?.body ?? '{}')).id)
        ? new Response(
            JSON.stringify({ ok: false, error: { code: 'common.forbidden', details } }),
            { status: 403 },
          )
        : original(url, init)
    expect(await run([...argv, '-o', 'json'], f.io)).toBe(4)
    expect(f.out()).toBe('')
    expect(f.error()).toMatchObject({
      code: 'common.forbidden',
      message: details.message,
      hint: details.hint,
      details: { reason: 'canvas_unreachable' },
    })
  })
})

describe('event streams refused as canvas_unreachable', () => {
  const details = canvasUnreachableDetails('events')
  const refusal = () =>
    new Response(JSON.stringify({ ok: false, error: { code: 'common.forbidden', details } }), {
      status: 403,
      headers: { 'content-type': 'application/json' },
    })

  it('shows the message and hint from `opencove events`', async () => {
    const f = eventsFixture([])
    const original = f.fetch.getMockImplementation()!
    f.fetch.mockImplementation(async (url: string, init?: RequestInit) =>
      url.includes('/events') ? refusal() : original(url, init),
    )
    expect(await run(['events'], f.io)).toBe(4)
    expect(JSON.parse(f.err().trim().split('\n').at(-1)!).error).toMatchObject({
      code: 'common.forbidden',
      message: details.message,
      hint: details.hint,
      details: { reason: 'canvas_unreachable' },
    })
  })

  it('shows the message and hint from the agent event stream', async () => {
    const controller = new AbortController()
    await expect(
      agentEvents({
        connection: { endpoint: 'http://fake', token: 'secret' },
        nodeId: 'node-123',
        epoch: 'epoch',
        afterSeq: 5,
        fetch: (async () => refusal()) as typeof globalThis.fetch,
        signal: controller.signal,
      }).next(),
    ).rejects.toMatchObject({
      exitCode: 4,
      message: details.message,
      hint: details.hint,
    })
  })

  it('keeps the generic text for a 403 that carries no envelope', async () => {
    const controller = new AbortController()
    await expect(
      agentEvents({
        connection: { endpoint: 'http://fake', token: 'secret' },
        nodeId: 'node-123',
        epoch: 'epoch',
        afterSeq: 5,
        fetch: (async () => new Response('', { status: 403 })) as typeof globalThis.fetch,
        signal: controller.signal,
      }).next(),
    ).rejects.toMatchObject({
      code: 'agent.stream_failed',
      exitCode: 4,
      message: 'Agent event stream refused (HTTP 403).',
    })
  })
})

describe('whoami canvasReachable', () => {
  it('passes a boolean through and tells a remote terminal where its tree lives', async () => {
    const f = identityFixture()
    f.values['system.whoami'] = { ...who, canvasReachable: false }
    let err = ''
    f.io.stderr.write = text => {
      err += text
    }
    expect(await run(['whoami', '--tree'], f.io)).toBe(0)
    expect(JSON.parse(f.out())).toMatchObject({ canvasReachable: false, nodeId: who.nodeId })
    expect(err).toContain(
      'Notice: this terminal runs on another Worker; your agent tree lives on Home and is not reachable from here.',
    )
    expect(f.requests.filter(request => request.id === 'agent.list')).toHaveLength(0)
  })

  it('shows canvasReachable true without a notice', async () => {
    const f = identityFixture()
    f.values['system.whoami'] = { ...who, canvasReachable: true }
    let err = ''
    f.io.stderr.write = text => {
      err += text
    }
    expect(await run(['whoami'], f.io)).toBe(0)
    expect(JSON.parse(f.out())).toMatchObject({ canvasReachable: true })
    expect(err).not.toContain('another Worker')
  })

  it('ignores a value that is not a boolean', async () => {
    const f = identityFixture()
    f.values['system.whoami'] = { ...who, canvasReachable: 'no' }
    expect(await run(['whoami'], f.io)).toBe(0)
    expect(JSON.parse(f.out())).not.toHaveProperty('canvasReachable')
  })

  it('omits the field when an older Worker does not send it', async () => {
    const f = identityFixture()
    expect(await run(['whoami'], f.io)).toBe(0)
    expect(JSON.parse(f.out())).not.toHaveProperty('canvasReachable')
  })
})
