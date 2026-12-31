import { afterEach, expect, it, vi } from 'vitest'
import { createManagedClaudeDeliveryRuntime } from '../../../src/app/main/controlSurface/managedClaudeDeliveryRuntime'
import { registerSystemHandlers } from '../../../src/app/main/controlSurface/handlers/systemHandlers'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import {
  compatibilityFixture,
  absent,
  context,
} from '../contexts/managedClaudeLaunchCompatibility.helpers'

afterEach(() => vi.unstubAllEnvs())

// The variable paused managed Claude updates up to 0.7.0. A Worker service may still set it.
it.each([undefined, '0'])(
  'keeps the conversation of a Claude window with OPENCOVE_MANAGED_CLAUDE_BINDINGS=%s',
  async value => {
    vi.stubEnv('OPENCOVE_MANAGED_CLAUDE_BINDINGS', value)
    const f = compatibilityFixture()
    const delivery = createManagedClaudeDeliveryRuntime({
      getStore: f.getPersistenceStore,
      killExactRuntime: f.kill,
      hasRuntime: () => true,
    })
    const surface = createControlSurface()
    registerSystemHandlers(surface, { appVersion: 'test' })
    // A window of 0.6.0 or 0.7.0 refuses to restart Claude agents, or shows them as paused,
    // unless it finds these marks.
    expect(
      await surface.invoke(context, { kind: 'query', id: 'system.capabilities', payload: {} }),
    ).toMatchObject({
      ok: true,
      value: {
        features: {
          managedClaudeResumeBindingV1: true,
          managedClaudeResumeBindingDeliveryV1: true,
          managedClaudeResumeBindingWritesEnabled: true,
        },
      },
    })
    const payload = {
      canvasNodeId: 'agent',
      cwd: '/repo',
      provider: 'claude-code' as const,
      prompt: '',
      intent: { kind: 'launchNew' as const, expected: absent },
    }
    try {
      await delivery.managedClaude.run(
        context,
        payload,
        payload,
        async () => ({ nodeId: 'agent', projectId: 'workspace', spaceId: '' }),
        async () => ({
          sessionId: 'new',
          provider: 'claude-code',
          resumeSessionId: 'A',
          executionContext: { endpoint: { kind: 'local' } },
        }),
      )
      expect(f.store.activateManagedClaudeRuntime).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          nodeId: 'agent',
          runtimeSessionId: 'new',
          tuple: { resumeSessionId: 'A', resumeSessionIdVerified: true },
        }),
      )
    } finally {
      delivery.managedClaude.dispose()
      f.runtime.dispose()
    }
  },
)
