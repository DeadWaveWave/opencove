// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerSessionInputHandlers } from '../../../src/app/main/controlSurface/handlers/sessionInputHandlers'
import type { PtyStreamHub } from '../../../src/app/main/controlSurface/ptyStream/ptyStreamHub'
import { sessionStopNodeOperation } from '../../../src/shared/contracts/controlSurface/operations/domains/session'
import {
  createInMemoryPersistenceStore,
  createMinimalState,
} from './controlSurfaceHttpServer.sessionStreaming.testUtils'

/** session.stopNode protects the calling session grant's own terminal, as node.delete does. */
async function setup() {
  const store = createInMemoryPersistenceStore()
  const state = createMinimalState('/repo', 'project', 'space')
  state.workspaces[0].nodes = ['shell', 'child'].map(id => ({
    id,
    kind: 'terminal',
    sessionId: `${id}-session`,
    title: id,
    position: { x: 0, y: 0 },
    width: 400,
    height: 300,
    status: null,
    startedAt: null,
    endedAt: null,
    exitCode: null,
    lastError: null,
    agent: null,
    task: null,
    scrollback: null,
    labelColorOverride: null,
  }))
  await store.writeAppState(state)
  const kill = vi.fn()
  const noteStopRequested = vi.fn()
  const surface = createControlSurface()
  registerSessionInputHandlers(surface, {
    getPersistenceStore: async () => store,
    ptyRuntime: { kill },
    ptyStreamHub: { isSessionActive: () => true, noteStopRequested } as unknown as PtyStreamHub,
  })
  const grant = {
    kind: 'session-grant' as const,
    grant: {
      grantId: 'g',
      tier: 'interact' as const,
      createdAt: '',
      projectId: 'project',
      spaceId: 'space',
      nodeId: 'shell',
      sessionId: 'shell-session',
    },
    control: { level: 'operator' as const },
  }
  const stop = (payload: Record<string, unknown>, asGrant = true) =>
    surface.invoke(
      { now: () => new Date(), ...(asGrant ? { requestAuth: grant } : {}) },
      { kind: 'command', id: 'session.stopNode', payload },
    )
  return { kill, noteStopRequested, stop }
}

it('refuses the caller’s own terminal without includingSelf; nothing is killed', async () => {
  const { kill, stop } = await setup()
  const refused = await stop({ nodeId: 'shell', sessionId: 'shell-session' })
  expect(refused).toMatchObject({
    ok: false,
    error: {
      code: 'common.invalid_input',
      details: { reason: 'including_self_required', nodeId: 'shell' },
    },
  })
  expect(JSON.stringify(refused)).toContain('Nothing was changed.')
  expect(kill).not.toHaveBeenCalled()
})

it('stops the caller’s own terminal with includingSelf and records the stop before the kill', async () => {
  const { kill, noteStopRequested, stop } = await setup()
  const stopped = await stop({ nodeId: 'shell', sessionId: 'shell-session', includingSelf: true })
  expect(stopped).toMatchObject({ ok: true, value: { requested: true, stopped: true } })
  expect(noteStopRequested).toHaveBeenCalledWith('shell-session')
  expect(kill).toHaveBeenCalledExactlyOnceWith('shell-session')
  expect(noteStopRequested.mock.invocationCallOrder[0]).toBeLessThan(
    kill.mock.invocationCallOrder[0],
  )
})

it('stops another terminal, and any terminal for a caller without a grant', async () => {
  const { kill, stop } = await setup()
  expect(await stop({ nodeId: 'child', sessionId: 'child-session' })).toMatchObject({ ok: true })
  expect(await stop({ nodeId: 'shell', sessionId: 'shell-session' }, false)).toMatchObject({
    ok: true,
  })
  expect(kill.mock.calls).toEqual([['child-session'], ['shell-session']])
})

it('accepts includingSelf in the schema and keeps it through normalization', () => {
  const input = { nodeId: 'node', sessionId: 'session', includingSelf: true }
  expect(sessionStopNodeOperation.normalize(sessionStopNodeOperation.input.parse(input))).toEqual(
    input,
  )
})
