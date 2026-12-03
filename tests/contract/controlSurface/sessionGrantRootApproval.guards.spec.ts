// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'

// #427: workspace.approveRoot is guarded twice for an agent session, by the admin-scope ceiling and
// by the policy's own deny. Each guard is checked alone, so neither can be lost behind the other.

const interactGrant = { tier: 'interact', delegated: false } as const
const fullTierGrant = { tier: 'full', delegated: false } as never

afterEach(() => {
  vi.doUnmock('../../../src/app/main/controlSurface/http/sessionGrantPolicy')
  vi.doUnmock('../../../src/shared/contracts/controlSurface/operations')
  vi.resetModules()
})

describe('workspace.approveRoot guards for a session grant', () => {
  it('the admin-scope ceiling denies it even when the policy allows it', async () => {
    vi.resetModules()
    vi.doMock('../../../src/app/main/controlSurface/http/sessionGrantPolicy', () => ({
      sessionGrantRule: () => ({ access: 'allow' }),
    }))
    const { sessionGrantAccess, sessionGrantAllowsOperation } =
      await import('../../../src/app/main/controlSurface/http/sessionGrantAuthorization')

    expect(sessionGrantAllowsOperation('workspace.approveRoot', interactGrant)).toBe(false)
    expect(sessionGrantAllowsOperation('workspace.approveRoot', fullTierGrant)).toBe(false)
    expect(sessionGrantAccess('workspace.approveRoot', interactGrant).access).toBe('denied')
  })

  it('the policy denies it even when the operation is not admin scope', async () => {
    vi.resetModules()
    vi.doMock('../../../src/shared/contracts/controlSurface/operations', async importOriginal => {
      const original =
        await importOriginal<
          typeof import('../../../src/shared/contracts/controlSurface/operations')
        >()
      return {
        ...original,
        getControlSurfaceOperation: (id: string) => {
          const op = original.getControlSurfaceOperation(id)
          return op && id === 'workspace.approveRoot' ? { ...op, scope: 'interact' } : op
        },
      }
    })
    const { sessionGrantAccess, sessionGrantAllowsOperation } =
      await import('../../../src/app/main/controlSurface/http/sessionGrantAuthorization')

    expect(sessionGrantAllowsOperation('workspace.approveRoot', interactGrant)).toBe(false)
    expect(sessionGrantAccess('workspace.approveRoot', interactGrant).access).toBe('denied')
  })

  it('control: an interact-scope operation the policy allows is allowed', async () => {
    vi.resetModules()
    const { sessionGrantAllowsOperation } =
      await import('../../../src/app/main/controlSurface/http/sessionGrantAuthorization')

    expect(sessionGrantAllowsOperation('system.ping', interactGrant)).toBe(true)
  })
})
