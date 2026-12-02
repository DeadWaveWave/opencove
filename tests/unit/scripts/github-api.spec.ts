import { describe, expect, it } from 'vitest'
import { createApi } from '../../../scripts/lib/github-api.mjs'

type Answer = { ok: boolean; status: number; json: () => Promise<unknown> }

function api(answers: Answer[]) {
  const calls: string[] = []
  const delays: number[] = []
  const call = createApi({
    fetchImpl: async (_url: string, init: { method?: string }) => {
      calls.push(init.method ?? 'GET')
      const next = answers.shift()
      if (!next) {
        throw new Error('no more answers')
      }
      return next
    },
    apiUrl: 'https://api.github.com',
    token: 't',
    sleep: async (ms: number) => void delays.push(ms),
  })
  return { call, calls, delays }
}

const ok = (body: unknown): Answer => ({ ok: true, status: 200, json: async () => body })
const failing = (status: number): Answer => ({ ok: false, status, json: async () => ({}) })
// What the real rerun-failed-jobs answers: success, and a body that is not JSON.
const emptyBody: Answer = {
  ok: true,
  status: 201,
  json: async () => {
    throw new SyntaxError('Unexpected end of JSON input')
  },
}

describe('createApi', () => {
  it('retries a GET after a 5xx and returns the later answer', async () => {
    const { call, calls, delays } = api([failing(503), failing(502), ok({ done: true })])
    await expect(call('GET', '/x')).resolves.toEqual({ done: true })
    expect(calls).toEqual(['GET', 'GET', 'GET'])
    expect(delays).toHaveLength(2)
  })

  it('gives up on a GET after three attempts', async () => {
    const { call, calls } = api([failing(503), failing(503), failing(503)])
    await expect(call('GET', '/x')).rejects.toThrow(/503/)
    expect(calls).toHaveLength(3)
  })

  it.each([502, 503, 429])('sends a POST once when it is answered with %i', async status => {
    const { call, calls } = api([failing(status), ok({})])
    await expect(call('POST', '/x', { a: 1 })).rejects.toThrow()
    expect(calls).toEqual(['POST'])
  })

  it('sends a POST once when the network fails', async () => {
    const calls: string[] = []
    const call = createApi({
      fetchImpl: async (_url: string, init: { method?: string }) => {
        calls.push(init.method ?? 'GET')
        throw new Error('socket hang up')
      },
      apiUrl: 'https://api.github.com',
      token: 't',
      sleep: async () => {},
    })
    await expect(call('POST', '/x')).rejects.toThrow('socket hang up')
    expect(calls).toEqual(['POST'])
  })

  it('takes a successful write with an empty body as {} and sends it once', async () => {
    const { call, calls } = api([emptyBody, ok({})])
    await expect(call('POST', '/x')).resolves.toEqual({})
    expect(calls).toEqual(['POST'])
  })

  it('does not take an empty body of a GET for success', async () => {
    const { call, calls } = api([emptyBody, emptyBody, emptyBody])
    await expect(call('GET', '/x')).rejects.toThrow()
    expect(calls).toHaveLength(3)
  })
})
