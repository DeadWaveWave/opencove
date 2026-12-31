import { describe, it, expect, vi } from 'vitest'
import { admitManagedClaudeLaunch } from '../../../src/app/main/controlSurface/managedClaudeLaunchRuntime'
import { registerSessionPrepareOrReviveHandler } from '../../../src/app/main/controlSurface/handlers/sessionPrepareOrReviveHandler'
import type { PtyStreamHub } from '../../../src/app/main/controlSurface/ptyStream/ptyStreamHub'
import {
  compatibilityFixture,
  context,
  absent,
  deferred,
} from './managedClaudeLaunchCompatibility.helpers'

describe('managed Claude launch and a concurrent recovery', () => {
  it('joins an owned replacement before its deferred identity read', async () => {
    const f = compatibilityFixture()
    await f.runtime.ready()
    await f.store.activateManagedClaudeRuntime({
      nodeId: 'agent',
      activationId: 'owned',
      runtimeSessionId: 'live',
      tuple: { resumeSessionId: 'cached', resumeSessionIdVerified: true },
    })
    f.spawn.mockImplementation(async () => {
      await admitManagedClaudeLaunch('claude-code', '/repo')
      return {
        sessionId: 'replacement',
        provider: 'claude-code',
        resumeSessionId: 'new',
        executionContext: { endpoint: { kind: 'local' } },
      }
    })
    const identityRead = deferred<typeof f.state>(),
      entered = deferred<void>()
    f.store.readAppState.mockImplementationOnce(() => {
      entered.resolve()
      return identityRead.promise
    })
    registerSessionPrepareOrReviveHandler(f.surface, {
      getPersistenceStore: f.getPersistenceStore,
      ptyStreamHub: { isSessionActive: () => true } as unknown as PtyStreamHub,
      ptyRuntime: {} as never,
      terminalRecoverySpawnAdmission: f.admission.terminalRecoverySpawnAdmission,
    })
    const launching = f.launch({
      intent: {
        kind: 'launchNew',
        expected: {
          activationId: 'owned',
          tuple: { resumeSessionId: 'cached', resumeSessionIdVerified: true },
        },
      },
    })
    await entered.promise
    const preparing = f.surface.invoke(context, {
      kind: 'command',
      id: 'session.prepareOrRevive',
      payload: { workspaceId: 'workspace' },
    })
    try {
      await vi.waitFor(() => expect(f.store.readAppState).toHaveBeenCalledTimes(2))
      identityRead.resolve(f.state)
      expect(await launching).toMatchObject({ ok: true })
      expect(await preparing).toMatchObject({
        ok: true,
        value: {
          nodes: [
            {
              recoveryState: 'live',
              sessionId: 'replacement',
              managedClaudeBinding: { runtimeSessionId: 'replacement' },
            },
          ],
        },
      })
      expect(f.kill).toHaveBeenCalledExactlyOnceWith('live')
      expect(f.store.activateManagedClaudeRuntime).toHaveBeenCalledTimes(3)
    } finally {
      identityRead.resolve(f.state)
      await Promise.all([launching, preparing])
      f.runtime.dispose()
    }
  })
  it.each([true, false])('rejects a retired identity, intent=%s', async explicit => {
    const f = compatibilityFixture({ retired: true, persisted: false })
    try {
      expect(
        await f.launch(explicit ? { intent: { kind: 'launchNew', expected: absent } } : {}),
      ).toMatchObject({
        ok: false,
        error: { code: 'agent.managed_launch_rejected', details: { reason: 'nodeGone' } },
      })
      expect(f.spawn).not.toHaveBeenCalled()
    } finally {
      f.runtime.dispose()
    }
  })
  it('reattaches an unowned live Codex node while launch identity is pending', async () => {
    const f = compatibilityFixture({ provider: 'codex' })
    await f.runtime.ready()
    const identityRead = deferred<typeof f.state>(),
      entered = deferred<void>()
    f.store.readAppState.mockImplementationOnce(() => {
      entered.resolve()
      return identityRead.promise
    })
    registerSessionPrepareOrReviveHandler(f.surface, {
      getPersistenceStore: f.getPersistenceStore,
      ptyStreamHub: { isSessionActive: (id: string) => id === 'live' } as PtyStreamHub,
      ptyRuntime: {} as never,
      terminalRecoverySpawnAdmission: f.admission.terminalRecoverySpawnAdmission,
    })
    const launching = f.launch()
    await entered.promise
    let prepared: unknown
    const preparing = f.surface
      .invoke(context, {
        kind: 'command',
        id: 'session.prepareOrRevive',
        payload: { workspaceId: 'workspace' },
      })
      .then(result => {
        prepared = result
      })
    try {
      await vi.waitFor(
        () =>
          expect(prepared).toMatchObject({
            ok: true,
            value: { nodes: [{ recoveryState: 'live', sessionId: 'live' }] },
          }),
        { timeout: 100 },
      )
      expect(f.store.activateManagedClaudeRuntime).not.toHaveBeenCalled()
    } finally {
      identityRead.resolve(f.state)
      await launching
      await preparing
      f.runtime.dispose()
    }
  })
})

it('does not reserve a preparation after the caller retires during store readiness', async () => {
  const f = compatibilityFixture({ live: false })
  const handle = vi.fn(async () => ({ nodes: [] }))
  f.surface.register('session.prepareOrRevive', {
    kind: 'command',
    validate: value => value,
    handle,
  })
  const reserve = vi.spyOn(f.runtime.owner, 'reserve')
  let active = true
  const ready = f.runtime.ready
  f.runtime.ready = async () => {
    const store = await ready()
    active = false
    return store
  }
  try {
    const result = await f.surface.invoke(
      {
        ...context,
        assertActive: () => {
          if (!active) {
            throw new Error('Caller retired')
          }
        },
      },
      { kind: 'command', id: 'session.prepareOrRevive', payload: { workspaceId: 'workspace' } },
    )
    expect(result.ok).toBe(false)
    expect(reserve).not.toHaveBeenCalled()
    expect(handle).not.toHaveBeenCalled()
  } finally {
    f.runtime.dispose()
  }
})

it.each([
  { change: 'another launch takes the node over', reason: 'conflict' },
  { change: 'the window is closed', reason: 'nodeGone' },
])('stops a launch without a binding when $change', async ({ reason }) => {
  const node = { retired: false }
  const f = compatibilityFixture(node)
  try {
    const launching = f.runtime.run(
      context,
      { canvasNodeId: 'agent' },
      { provider: 'codex', cwd: '/repo', prompt: '' },
      async () => ({ nodeId: 'agent', projectId: 'workspace', spaceId: '' }),
      async admitted => {
        admitted.assertActive?.()
        if (reason === 'nodeGone') {
          node.retired = true
        } else {
          await f.store.activateManagedClaudeRuntime({
            nodeId: 'agent',
            activationId: 'other',
            runtimeSessionId: 'other',
            tuple: absent.tuple,
          })
        }
        admitted.assertActive?.()
        return f.spawn()
      },
    )
    await expect(launching).rejects.toMatchObject({
      code: 'agent.managed_launch_rejected',
      details: { nodeId: 'agent', reason },
    })
    expect(f.spawn).not.toHaveBeenCalled()
  } finally {
    f.runtime.dispose()
  }
})
