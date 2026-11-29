// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createControlSurfaceHttpRuntime } from '../../../src/app/main/controlSurface/controlSurfaceHttpRuntime'
import { normalizePersistedAppState } from '../../../src/platform/persistence/sqlite/normalize'
import {
  createInMemoryPersistenceStore,
  createMinimalState,
} from '../../contract/controlSurface/controlSurfaceHttpServer.sessionStreaming.testUtils'
import { context } from '../contexts/managedClaudeLaunchCompatibility.helpers'

let directory = ''
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'opencove-runtime-agent-exit-'))
})
afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

function stateWithAgent(sessionId: string | null) {
  const initial = createMinimalState(directory, 'project', 'space')
  return {
    ...initial,
    workspaces: [
      {
        ...initial.workspaces[0],
        nodes: [
          {
            id: 'agent',
            kind: 'agent',
            title: 'Agent',
            sessionId,
            status: 'running',
            position: { x: 0, y: 0 },
            width: 600,
            height: 400,
          },
        ],
      },
    ],
  }
}

async function setup(options: { killOnDispose?: string[] } = {}) {
  const store = createInMemoryPersistenceStore()
  // The fixture's raw write is a no-op; commit through the real in-memory state instead.
  store.writeWorkspaceStateRaw = async raw => await store.writeAppState(JSON.parse(raw))
  const exitListeners = new Set<(event: { sessionId: string; exitCode: number }) => void>()
  const runtime = createControlSurfaceHttpRuntime({
    userDataPath: directory,
    token: 'fixture',
    createPersistenceStore: async () => store,
    ownsPtyRuntime: options.killOnDispose !== undefined,
    ptyRuntime: {
      spawnSession: vi.fn(),
      // A real runtime kills its PTYs on dispose, and each death is reported as an exit.
      dispose: async () => {
        for (const sessionId of options.killOnDispose ?? []) {
          emitExit(sessionId, 137)
        }
      },
      write: () => {},
      resize: vi.fn(),
      kill: () => {},
      onData: () => () => {},
      onExit: listener => {
        exitListeners.add(listener)
        return () => exitListeners.delete(listener)
      },
    },
  })
  function emitExit(sessionId: string, exitCode: number) {
    for (const listener of exitListeners) {
      listener({ sessionId, exitCode })
    }
  }
  let invoke!: (id: string, payload: unknown) => Promise<unknown>
  runtime.registerHandlers(surface => {
    invoke = (id, payload) => surface.invoke(context, { kind: 'command', id, payload })
  })
  await runtime.ready
  const agent = async () =>
    normalizePersistedAppState(await store.readAppState())?.workspaces[0]?.nodes[0]
  return { runtime, store, invoke, emitExit, agent, exitListeners }
}

it('records an exit that preceded the commit that binds its session', async () => {
  const { runtime, store, invoke, emitExit, agent } = await setup()
  try {
    await store.writeAppState(stateWithAgent(null))
    emitExit('early-session', 2)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(await agent()).toMatchObject({ status: 'running' })

    // A renderer-style commit now binds the session; the recorder reconciles on that commit.
    await invoke('sync.writeWorkspaceStateRaw', {
      raw: JSON.stringify(stateWithAgent('early-session')),
    })
    await vi.waitFor(async () =>
      expect(await agent()).toMatchObject({ status: 'failed', exitCode: 2 }),
    )
  } finally {
    await runtime.dispose()
  }
})

it('records the exit of a bound session, once, with the Worker clock', async () => {
  const { runtime, store, emitExit, agent } = await setup()
  try {
    await store.writeAppState(stateWithAgent('bound-session'))
    emitExit('bound-session', 0)
    await vi.waitFor(async () =>
      expect(await agent()).toMatchObject({ status: 'exited', exitCode: 0 }),
    )
    const recorded = (await agent())!.endedAt
    expect(recorded).toEqual(expect.any(String))
    emitExit('bound-session', 7)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(await agent()).toMatchObject({ status: 'exited', exitCode: 0, endedAt: recorded })
  } finally {
    await runtime.dispose()
  }
})

it('records nothing once shutdown has begun, because shutdown is what kills the PTYs', async () => {
  const { runtime, store, emitExit, agent } = await setup()
  try {
    await store.writeAppState(stateWithAgent('bound-session'))
    runtime.beginShutdown()
    emitExit('bound-session', 1)
    await runtime.dispose()
    expect(await agent()).toMatchObject({ status: 'running', exitCode: null })
  } finally {
    await runtime.dispose()
  }
})

it('lets a write in flight at dispose land before persistence closes, and drops its listener', async () => {
  const { runtime, store, emitExit, agent, exitListeners } = await setup()
  await store.writeAppState(stateWithAgent('bound-session'))
  const realWrite = store.writeAppState
  let release!: () => void
  const held = new Promise<void>(resolve => {
    release = resolve
  })
  let started!: () => void
  const writeStarted = new Promise<void>(resolve => {
    started = resolve
  })
  store.writeAppState = async (state, options) => {
    started()
    await held
    return await realWrite(state, options)
  }
  emitExit('bound-session', 5)
  await writeStarted
  setTimeout(release, 50)
  await runtime.dispose()
  expect(await agent()).toMatchObject({ status: 'failed', exitCode: 5 })
  expect(exitListeners.size).toBe(0)
})

it('does not record the deaths its own dispose causes by killing the PTYs', async () => {
  const { runtime, store, agent } = await setup({ killOnDispose: ['bound-session'] })
  await store.writeAppState(stateWithAgent('bound-session'))
  await runtime.dispose()
  expect(await agent()).toMatchObject({ status: 'running', exitCode: null })
})
