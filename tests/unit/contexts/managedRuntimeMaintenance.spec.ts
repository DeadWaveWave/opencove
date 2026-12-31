// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import type { ControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerManagedRuntimeHandlers } from '../../../src/app/main/controlSurface/handlers/managedRuntimeHandlers'
import { ManagedRuntimeMaintenance } from '../../../src/contexts/topology/application/ManagedRuntimeMaintenance'

describe('managed runtime maintenance admission', () => {
  it('refuses an upgrade while accepted work or a live idle shell exists', () => {
    let idle = true
    const owner = new ManagedRuntimeMaintenance(() => idle)
    const leave = owner.enter()
    expect(owner.acquire('update')).toBe(false)
    leave()
    idle = false
    expect(owner.acquire('update')).toBe(false)
    idle = true
    expect(owner.acquire('update')).toBe(true)
    expect(() => owner.enter()).toThrow('maintenance')
  })

  it('fences stale cancellation and stop requests', () => {
    const owner = new ManagedRuntimeMaintenance(() => true)
    expect(owner.acquire('first')).toBe(true)
    owner.release('first')
    expect(owner.acquire('second')).toBe(true)
    expect(() => owner.release('first')).toThrow()
    expect(() => owner.commitStop('first')).toThrow()
    expect(owner.phase).toBe('maintenance')
    owner.commitStop('second')
    expect(() => owner.release('second')).toThrow()
  })

  it('holds candidate ingress closed until the recorded activation is acknowledged', () => {
    const owner = new ManagedRuntimeMaintenance(() => true, 'candidate')
    expect(() => owner.enter()).toThrow()
    expect(() => owner.activate('wrong')).toThrow()
    owner.activate('candidate')
    expect(owner.phase).toBe('active')
    expect(owner.enter()).toBeTypeOf('function')
  })
})

it.each(['acquire', 'release', 'activate', 'stop'])(
  'rejects wrong maintenance identity before %s side effects',
  async action => {
    const actual = createControlSurface()
    const mutation = vi.fn()
    const requestShutdown = vi.fn()
    registerManagedRuntimeHandlers(actual, {
      instanceId: 'instance-1',
      requestShutdown,
      maintenance: {
        acquire: mutation,
        release: mutation,
        activate: mutation,
        commitStop: mutation,
      } as unknown as Parameters<typeof registerManagedRuntimeHandlers>[1]['maintenance'],
    })
    const response = await actual.invoke(
      { now: () => new Date() } as Parameters<ControlSurface['invoke']>[0],
      {
        id: 'worker.maintenance.' + action,
        kind: 'command',
        payload: { instanceId: 'wrong', lease: 'lease-1' },
      },
    )
    expect(response).toMatchObject({
      ok: false,
      error: {
        code: 'common.unavailable',
        debugMessage: 'Invalid maintenance target or lease.',
        details: { issues: [{ path: [], message: 'Invalid maintenance target or lease.' }] },
      },
    })
    expect(mutation).not.toHaveBeenCalled()
    expect(requestShutdown).not.toHaveBeenCalled()
  },
)
