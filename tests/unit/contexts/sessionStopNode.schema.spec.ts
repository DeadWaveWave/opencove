// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerOperationIntrospectionHandlers } from '../../../src/app/main/controlSurface/handlers/operationIntrospectionHandlers'
import { registerSessionInputHandlers } from '../../../src/app/main/controlSurface/handlers/sessionInputHandlers'
import type { PtyStreamHub } from '../../../src/app/main/controlSurface/ptyStream/ptyStreamHub'
import { sessionStopNodeOperation } from '../../../src/shared/contracts/controlSurface/operations/domains/session'
import {
  createInMemoryPersistenceStore,
  createMinimalState,
} from '../../contract/controlSurface/controlSurfaceHttpServer.sessionStreaming.testUtils'
import { validateOperationInput } from '../../support/validateOperationInput'

/** The probe of the CLI that shipped before agent stop became Close, copied unchanged. */
function supportsAgentOnly(schema: unknown): boolean {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    return false
  }
  const value = schema as Record<string, unknown>
  const properties = value.properties as Record<string, unknown> | undefined
  const agentOnly = properties?.agentOnly as { const?: unknown } | undefined
  return (
    agentOnly?.const === true ||
    [value.anyOf, value.oneOf].some(
      branches => Array.isArray(branches) && branches.some(supportsAgentOnly),
    )
  )
}

const ctx = { now: () => new Date() }

describe('session.stopNode is only the node-addressed process control', () => {
  it('advertises no agentOnly field, so an older CLI exits 5 before any kill', async () => {
    const surface = createControlSurface()
    registerSessionInputHandlers(surface, {
      getPersistenceStore: async () => createInMemoryPersistenceStore(),
      ptyRuntime: { kill: vi.fn() },
      ptyStreamHub: {} as unknown as PtyStreamHub,
    })
    registerOperationIntrospectionHandlers(surface)
    const described = (await surface.invoke(ctx, {
      kind: 'query',
      id: 'system.operation.describe',
      payload: { id: 'session.stopNode' },
    })) as { ok: true; value: { inputSchema: unknown } }
    expect(JSON.stringify(described.value.inputSchema)).not.toContain('agentOnly')
    expect(supportsAgentOnly(described.value.inputSchema)).toBe(false)
  })

  it('stays an interact-scope command', () => {
    expect(sessionStopNodeOperation.scope).toBe('interact')
    expect(sessionStopNodeOperation.kind).toBe('command')
  })

  it('keeps accepting exactly nodeId and sessionId, as plugins send them', () => {
    const input = { nodeId: 'node', sessionId: 'session' }
    expect(validateOperationInput(sessionStopNodeOperation, input)).toEqual(input)
  })

  it.each([true, false, 'true', null, 1])(
    'refuses a request that still carries agentOnly %j instead of silently dropping the guard',
    agentOnly => {
      const input = { nodeId: 'node', sessionId: 'session', agentOnly }
      expect(() => validateOperationInput(sessionStopNodeOperation, input)).toThrow(
        expect.objectContaining({
          code: 'common.invalid_input',
          debugMessage: expect.stringContaining('agentOnly'),
        }),
      )
    },
  )

  it('kills nothing for a stale agentOnly request, even for a live idle agent, over the real handler', async () => {
    const store = createInMemoryPersistenceStore()
    const state = createMinimalState('/repo', 'project', 'space')
    state.workspaces[0].nodes = [
      {
        id: 'node',
        kind: 'agent',
        sessionId: 'shell',
        title: 'Agent',
        position: { x: 0, y: 0 },
        width: 400,
        height: 300,
        status: 'running',
        startedAt: null,
        endedAt: null,
        exitCode: null,
        lastError: null,
        agent: null,
        task: null,
        scrollback: null,
        labelColorOverride: null,
      },
    ]
    await store.writeAppState(state)
    const kill = vi.fn()
    const surface = createControlSurface()
    registerSessionInputHandlers(surface, {
      getPersistenceStore: async () => store,
      ptyRuntime: { kill },
      ptyStreamHub: {
        isSessionActive: () => true,
        observeAgentState: () => ({ nodeId: 'node', sessionId: 'shell', state: 'idle' }),
      } as unknown as PtyStreamHub,
    })
    const result = await surface.invoke(ctx, {
      kind: 'command',
      id: 'session.stopNode',
      payload: { nodeId: 'node', sessionId: 'shell', agentOnly: true },
    })
    expect(result).toMatchObject({ ok: false })
    expect(kill).not.toHaveBeenCalled()
  })

  it('still kills the bound session for the plugin form of the request', async () => {
    const store = createInMemoryPersistenceStore()
    const state = createMinimalState('/repo', 'project', 'space')
    state.workspaces[0].nodes = [
      {
        id: 'node',
        kind: 'agent',
        sessionId: 'agent-session',
        title: 'Agent',
        position: { x: 0, y: 0 },
        width: 400,
        height: 300,
        status: 'running',
        startedAt: null,
        endedAt: null,
        exitCode: null,
        lastError: null,
        agent: null,
        task: null,
        scrollback: null,
        labelColorOverride: null,
      },
    ]
    await store.writeAppState(state)
    const kill = vi.fn()
    const surface = createControlSurface()
    registerSessionInputHandlers(surface, {
      getPersistenceStore: async () => store,
      ptyRuntime: { kill },
      ptyStreamHub: { isSessionActive: () => true } as unknown as PtyStreamHub,
    })
    const result = await surface.invoke(ctx, {
      kind: 'command',
      id: 'session.stopNode',
      payload: { nodeId: 'node', sessionId: 'agent-session' },
    })
    expect(result).toMatchObject({ ok: true, value: { requested: true, stopped: true } })
    expect(kill).toHaveBeenCalledExactlyOnceWith('agent-session')
    expect(await store.readAppState()).toEqual(state) // The window stays: PQ4.
  })
})
