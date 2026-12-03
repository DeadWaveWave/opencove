import { describe, expect, it, vi } from 'vitest'
import { createSpaceLocalityResolver } from '../../../src/app/main/ipc/spaceLocality'

const endpoint = { hostname: '127.0.0.1', port: 1, token: 't' }

function resolver(
  response: unknown,
  options: { workerIsLocal?: boolean; endpoint?: typeof endpoint | null } = {},
) {
  const invoke = vi.fn(async () => response as never)
  const resolve = createSpaceLocalityResolver({
    workerIsLocal: options.workerIsLocal ?? true,
    workerEndpointResolver: async () =>
      options.endpoint === undefined ? endpoint : options.endpoint,
    invoke,
  })
  return { resolve, invoke }
}

const resolved = (endpointId: string) => ({
  result: { ok: true, value: { mountId: 'm', endpointId } },
})

describe('space locality (is a Space on this computer?)', () => {
  it('says yes for a Space without a mount and asks nobody', async () => {
    const { resolve, invoke } = resolver(resolved('local'))
    expect(await resolve(null)).toBe(true)
    expect(invoke).not.toHaveBeenCalled()
  })

  it('says yes for a mount on the local endpoint of a Worker that runs here', async () => {
    const { resolve, invoke } = resolver(resolved('local'))
    expect(await resolve('m')).toBe(true)
    expect(invoke).toHaveBeenCalledWith(endpoint, {
      kind: 'query',
      id: 'mountTarget.resolve',
      payload: { mountId: 'm' },
    })
  })

  it('says no for a mount on a remote endpoint', async () => {
    expect(await resolver(resolved('ssh-prod')).resolve('m')).toBe(false)
  })

  it('says no for any mount when the Home Worker is remote, without asking it', async () => {
    const { resolve, invoke } = resolver(resolved('local'), { workerIsLocal: false })
    expect(await resolve('m')).toBe(false)
    expect(invoke).not.toHaveBeenCalled()
  })

  it.each([
    ['an unknown mount', { result: { ok: true, value: null } }],
    ['a refused query', { result: { ok: false, error: { code: 'x' } } }],
    ['no answer', { result: null }],
  ])('says no for %s', async (_name, response) => {
    expect(await resolver(response).resolve('m')).toBe(false)
  })

  it('says no when there is no endpoint, or asking fails', async () => {
    expect(await resolver(resolved('local'), { endpoint: null }).resolve('m')).toBe(false)

    const failing = createSpaceLocalityResolver({
      workerIsLocal: true,
      workerEndpointResolver: async () => endpoint,
      invoke: async () => {
        throw new Error('network down')
      },
    })
    expect(await failing('m')).toBe(false)
  })
})
