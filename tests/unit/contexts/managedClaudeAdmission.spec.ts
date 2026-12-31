import { expect, it, vi } from 'vitest'
import { compatibilityFixture, context, absent } from './managedClaudeLaunchCompatibility.helpers'

const undeclared = {}
const refused = {
  ok: false,
  error: {
    code: 'agent.managed_launch_rejected',
    details: { nodeId: 'agent', reason: 'clientUpgradeRequired' },
  },
}

// Such a client cannot follow the conversation the Worker keeps for the node (#970).
it.each([
  { provider: 'claude-code', mode: 'new' },
  { provider: 'claude-code', mode: 'resume', resumeSessionId: 'cached' },
  { provider: undefined },
  { provider: 'claude-code', intent: { kind: 'launchNew', expected: absent } },
])('refuses a Claude launch in a window for a client that declares nothing: %j', async payload => {
  const f = compatibilityFixture()
  const reserve = vi.spyOn(f.runtime.owner, 'reserve')
  const resume = vi.spyOn(f.runtime.owner.reservations, 'resume')
  try {
    expect(await f.launch(payload, undeclared)).toMatchObject(refused)
    expect(f.spawn).not.toHaveBeenCalled()
    expect(reserve).not.toHaveBeenCalled()
    expect(resume).not.toHaveBeenCalled()
    expect(f.store.activateManagedClaudeRuntime).not.toHaveBeenCalled()
  } finally {
    f.runtime.dispose()
  }
})

// A Home of any version starts an agent on a remote Worker like this; its window is not here.
it('starts a Claude session that belongs to no window here, and keeps no binding for it', async () => {
  const f = compatibilityFixture()
  try {
    expect(
      await f.launch({ canvasNodeId: undefined, workspaceId: undefined }, undeclared),
    ).toMatchObject({ ok: true, value: { sessionId: 'replacement' } })
    expect(f.store.activateManagedClaudeRuntime).not.toHaveBeenCalled()
  } finally {
    f.runtime.dispose()
  }
})

it('starts an agent of another provider for a client that declares nothing', async () => {
  const f = compatibilityFixture({ provider: 'codex' })
  try {
    expect(await f.launch({}, undeclared)).toMatchObject({ ok: true })
    expect(f.store.activateManagedClaudeRuntime).not.toHaveBeenCalled()
  } finally {
    f.runtime.dispose()
  }
})

it('refuses an undeclared launch of an owned window without superseding an admitted attempt', async () => {
  const f = compatibilityFixture()
  await f.runtime.ready()
  await f.store.activateManagedClaudeRuntime({
    nodeId: 'agent',
    activationId: 'A',
    runtimeSessionId: 'live',
    tuple: absent.tuple,
  })
  const attempt = f.runtime.owner.reserve('agent')
  const reserve = vi.spyOn(f.runtime.owner, 'reserve')
  expect(await f.launch({ provider: 'codex' }, undeclared)).toMatchObject(refused)
  expect(reserve).not.toHaveBeenCalled()
  expect(f.runtime.owner.isCurrent(attempt)).toBe(true)
  expect(f.spawn).not.toHaveBeenCalled()
  f.runtime.dispose()
})

it('attaches to a live agent for any client, and refuses to recover one that ended', async () => {
  const live = compatibilityFixture()
  await live.runtime.ready()
  // Reattach does not reserve at all.
  for (const clientFeatures of [undeclared, context.clientFeatures]) {
    expect(live.runtime.reservePreparation({ ...context, clientFeatures }, 'workspace')).toEqual(
      new Map(),
    )
  }
  live.runtime.dispose()

  const ended = compatibilityFixture({ live: false })
  await ended.runtime.ready()
  expect(() =>
    ended.runtime.reservePreparation({ ...context, clientFeatures: undeclared }, 'workspace'),
  ).toThrow(
    expect.objectContaining({
      code: 'agent.managed_launch_rejected',
      details: { nodeId: 'agent', reason: 'clientUpgradeRequired' },
    }),
  )
  expect((await ended.runtime.reservePreparation(context, 'workspace')).size).toBe(1)
  ended.runtime.dispose()
})

it('refuses an undeclared launch when ownership appears while the identity is read', async () => {
  const f = compatibilityFixture({ provider: 'codex' })
  let release!: () => void
  const pendingIdentity = new Promise<void>(resolve => {
    release = resolve
  })
  const read = f.store.readAppState.mockImplementationOnce(async () => {
    await pendingIdentity
    return f.state
  })
  const launching = f.launch({}, undeclared)
  await vi.waitFor(() => expect(read).toHaveBeenCalled())
  await f.store.activateManagedClaudeRuntime({
    nodeId: 'agent',
    activationId: 'new-owner',
    runtimeSessionId: 'live',
    tuple: absent.tuple,
  })
  release()
  expect(await launching).toMatchObject(refused)
  expect(f.spawn).not.toHaveBeenCalled()
  f.runtime.dispose()
})
