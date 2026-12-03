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

const resolved = (endpointId: string, rootPath = '/work/app') => ({
  result: { ok: true, value: { mountId: 'm', endpointId, rootPath } },
})

describe('space locality (is a Space on this computer?)', () => {
  it('says yes for a Space without a mount when the Home Worker runs here, and asks nobody', async () => {
    const { resolve, invoke } = resolver(resolved('local'))
    expect(await resolve(null)).toBe(true)
    expect(invoke).not.toHaveBeenCalled()
  })

  it('says no for a Space without a mount when the Home Worker is remote', async () => {
    const { resolve, invoke } = resolver(resolved('local'), { workerIsLocal: false })
    expect(await resolve(null, ['/work/app'])).toBe(false)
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

  describe('containment in the mount root', () => {
    const inside = (paths: string[], root = '/work/app', platform?: NodeJS.Platform) => {
      const invoke = vi.fn(async () => resolved('local', root) as never)
      return createSpaceLocalityResolver({
        workerIsLocal: true,
        workerEndpointResolver: async () => endpoint,
        invoke,
        platform,
      })('m', paths)
    }

    it('accepts the root, a folder below it and a project root that is the root', async () => {
      expect(await inside(['/work/app', '/work/app/src/deep'])).toBe(true)
      expect(await inside(['/work/app/src'], '/work/app/')).toBe(true)
    })

    it('refuses a folder outside the root and an unrelated project root', async () => {
      expect(await inside(['/other/app'])).toBe(false)
      expect(await inside(['/work/app/src', '/work'])).toBe(false)
    })

    it('refuses a prefix trick: /a/bc is not inside /a/b', async () => {
      expect(await inside(['/a/bc'], '/a/b')).toBe(false)
      expect(await inside(['/work/app-evil'])).toBe(false)
    })

    it('normalises .. segments before comparing', async () => {
      expect(await inside(['/work/app/../secret'])).toBe(false)
      expect(await inside(['/work/app/src/../lib'])).toBe(true)
    })

    it('refuses a relative path', async () => {
      expect(await inside(['app/src'])).toBe(false)
    })

    it('ignores case on Windows and macOS but not on Linux', async () => {
      expect(await inside(['C:\\Work\\APP\\src'], 'c:\\work\\app', 'win32')).toBe(true)
      expect(await inside(['C:\\Work\\App2'], 'c:\\work\\app', 'win32')).toBe(false)
      expect(await inside(['/Users/Me/PROJ/x'], '/users/me/proj', 'darwin')).toBe(true)
      expect(await inside(['/work/APP/x'], '/work/app', 'linux')).toBe(false)
    })
  })
})
