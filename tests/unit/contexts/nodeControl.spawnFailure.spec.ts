import { describe, expect, it, vi } from 'vitest'
import {
  createNodeForNodeControl,
  type NodeControlRuntimeDeps,
} from '../../../src/contexts/workspace/application/nodeControl/nodeControlUseCases'
import { createAppError, OpenCoveAppError } from '../../../src/shared/errors/appError'
import { unknownOutcomeDetails } from '../../../src/shared/errors/unknownOutcome'
import { createMinimalState } from '../../contract/controlSurface/controlSurfaceHttpServer.sessionStreaming.testUtils'
import type { NodeControlAppStateStore } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import type { SpaceLocatorResolverDeps } from '../../../src/contexts/workspace/application/nodeControl/spaceLocator'

function fixture() {
  const state = createMinimalState('/repo', 'project', 'space')
  const store: NodeControlAppStateStore = {
    readAppState: async () => structuredClone(state),
    readAppStateRevision: async () => 1,
    writeAppState: vi.fn(async () => ({ ok: true, level: 'full', bytes: 1, revision: 2 })),
  }
  const locatorDeps: SpaceLocatorResolverDeps = {
    listMounts: async () => [],
    caller: { operationId: 'node.create', authority: null },
    listEndpoints: async () => [
      {
        endpointId: 'local',
        kind: 'local',
        displayName: 'Local',
        createdAt: '',
        updatedAt: '',
        remote: null,
      },
    ],
    listWorktreesForMount: async () => [],
    listWorktreesForWorkspace: async () => [],
  }
  const runtime: NodeControlRuntimeDeps = {
    cleanupUncommittedSpawn: vi.fn(async () => {}),
    launchAgent: vi.fn(async () => {
      throw createAppError('agent.launch_failed')
    }),
    spawnTerminal: vi.fn(async () => {
      throw createAppError('terminal.spawn_failed', { debugMessage: 'Error: posix_spawnp failed.' })
    }),
    killSession: vi.fn(),
  }
  const create = (kind: 'terminal' | 'agent') =>
    createNodeForNodeControl({
      store,
      locatorDeps,
      runtime,
      now: new Date('2026-11-12T00:00:00.000Z'),
      input: {
        kind,
        space: { kind: 'spaceId', spaceId: 'space' },
        data: kind === 'agent' ? { provider: 'codex', prompt: 'Review the change' } : {},
      },
    })
  return { state, store, runtime, create }
}

async function failure(promise: Promise<unknown>): Promise<OpenCoveAppError> {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  )
  expect(error).toBeInstanceOf(OpenCoveAppError)
  return error as OpenCoveAppError
}

describe('node create is all-or-nothing when the runtime does not start', () => {
  it('a terminal that fails to spawn leaves no node and says so, with the runtime reason', async () => {
    const f = fixture()
    const error = await failure(f.create('terminal'))

    expect(f.store.writeAppState).not.toHaveBeenCalled()
    expect(f.state.workspaces[0].nodes).toEqual([])
    expect(f.runtime.cleanupUncommittedSpawn).toHaveBeenCalledTimes(1)
    expect(error.code).toBe('terminal.spawn_failed')
    expect(error.debugMessage).toBe(
      'The terminal could not be started; nothing was created. Reason: Error: posix_spawnp failed.',
    )
    expect(error.details).toEqual({ created: false, retryable: true })
  })

  it('an agent that fails to launch leaves no node; without a runtime reason the sentence stands alone', async () => {
    const f = fixture()
    const error = await failure(f.create('agent'))

    expect(f.store.writeAppState).not.toHaveBeenCalled()
    expect(error.code).toBe('agent.launch_failed')
    expect(error.debugMessage).toBe('The agent could not be started; nothing was created.')
    expect(error.details).toEqual({ created: false, retryable: true })
  })

  it('a refusal with its own reason passes through unchanged and is not marked retryable', async () => {
    const f = fixture()
    const refusal = createAppError('common.invalid_input', {
      details: { reason: 'invalid_spawn_environment' },
      debugMessage: 'The launch environment contains a null character.',
    })
    f.runtime.spawnTerminal = vi.fn(async () => {
      throw refusal
    })
    expect(await failure(f.create('terminal'))).toBe(refusal)
    expect(f.store.writeAppState).not.toHaveBeenCalled()
  })

  it.each(['terminal.spawn_failed', 'worker.unavailable'] as const)(
    'a start whose outcome is not known is not called "nothing was created": %s',
    async code => {
      const f = fixture()
      const unanswered = createAppError(code, { details: unknownOutcomeDetails('home_to_worker') })
      f.runtime.spawnTerminal = vi.fn(async () => {
        throw unanswered
      })
      expect(await failure(f.create('terminal'))).toBe(unanswered)
      expect(f.store.writeAppState).not.toHaveBeenCalled()
    },
  )
})
