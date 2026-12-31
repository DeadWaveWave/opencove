// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  invokeRemoteWorker,
  startedRemoteSessionId,
} from '../../../../src/app/main/controlSurface/remote/invokeRemoteWorker'

const endpoint = { hostname: '127.0.0.1', port: 1, token: 'token' }
const lost = { outcome: 'unknown', lostAnswer: 'home_to_worker' }

afterEach(() => vi.unstubAllGlobals())

const unanswered = [
  ['the connection breaks', async () => Promise.reject(new TypeError('fetch failed'))],
  ['the answer is empty', async () => new Response('')],
  ['the answer is not one of a Worker', async () => new Response('{}')],
  ['the answer is a page', async () => new Response('<html>', { status: 502 })],
] as const

const errorOf = async (kind: 'query' | 'command', answer: () => Promise<Response>) => {
  vi.stubGlobal('fetch', vi.fn(answer))
  return await invokeRemoteWorker(endpoint, { kind, id: 'example.operation', payload: null }).then(
    value => {
      throw new Error(`answered ${JSON.stringify(value)}`)
    },
    (error: { code?: string; details?: unknown }) => ({ code: error.code, details: error.details }),
  )
}

describe.each(unanswered)('a request to another Worker when %s', (_name, answer) => {
  it('may have made its change', async () => {
    expect(await errorOf('command', answer)).toEqual({ code: 'worker.unavailable', details: lost })
  })

  it('changed nothing when it reads', async () => {
    expect(await errorOf('query', answer)).toEqual({
      code: 'worker.unavailable',
      details: undefined,
    })
  })
})

it('does not know what a start without a session started', () => {
  expect(startedRemoteSessionId('pty.spawn', { sessionId: ' session ' })).toBe('session')
  expect(() => startedRemoteSessionId('pty.spawn', {})).toThrowError(
    expect.objectContaining({ code: 'worker.unavailable', details: lost }),
  )
})
