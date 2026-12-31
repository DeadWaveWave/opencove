import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createControlSurfaceHttpRuntime } from '../../../src/app/main/controlSurface/controlSurfaceHttpRuntime'
import { createHeadlessPtyRuntime } from '../../../src/app/worker/headlessPtyRuntime'
import { createAgentSessionObservation } from '../../../src/contexts/agent/infrastructure/watchers/createAgentSessionObservation'
import { createApprovedWorkspaceStoreForPath } from '../../../src/contexts/workspace/infrastructure/approval/ApprovedWorkspaceStoreCore'
import type { ControlSurfaceClientFeatures } from '../../../src/shared/contracts/controlSurface/clientFeatures'
import { FakeTerminalProcessEngine } from '../../support/FakeTerminalProcessEngine'
import {
  createInMemoryPersistenceStore,
  createMinimalState,
  invoke,
} from './controlSurfaceHttpServer.sessionStreaming.testUtils'

/**
 * A command can end before its spawn answer is handled: when the Worker is busy, Node delivers
 * the PTY host's `response`, `data` and `exit` messages in one turn, ahead of the spawn promise
 * (#947). The engine below always answers in that order.
 */
function engineThatExitsBeforeSpawnResolves(name: string): FakeTerminalProcessEngine {
  const engine = new FakeTerminalProcessEngine()
  let count = 0
  engine.spawn.mockImplementation(async () => {
    const sessionId = `${name}-${++count}`
    engine.emitData({ sessionId, data: `${name} output` })
    engine.emitExit({ sessionId, exitCode: 7 })
    return { sessionId }
  })
  return engine
}

/**
 * A home Worker and a remote Worker whose commands all end before their spawn is registered, one
 * project with a local mount and its `space` on the remote mount, and one project without a mount
 * with its `mountless-space`. A test can run the remote commands on an engine of its own, and put
 * something between the two Workers that listens on another port.
 */
export async function createFastExitWorkers({
  remoteEngine = engineThatExitsBeforeSpawnResolves('remote'),
  portToRemote = async (remotePort: number) => remotePort,
}: {
  remoteEngine?: FakeTerminalProcessEngine
  portToRemote?: (remotePort: number) => Promise<number>
} = {}) {
  const root = await mkdtemp(join(tmpdir(), 'opencove-plugin-fast-exit-'))
  const localRoot = join(root, 'local-files')
  const remoteRoot = join(root, 'remote-files')
  const plugin = join(root, 'plugin')
  await Promise.all([localRoot, remoteRoot, plugin].map(path => mkdir(path)))
  await writeFile(
    join(plugin, 'opencove.plugin.json'),
    JSON.stringify({
      apiVersion: 1,
      id: 'fast-exit',
      version: '1.0.0',
      displayName: 'Fast exit',
      description: 'Fast exit fixture',
      view: { entry: 'index.html' },
      preview: 'index.html',
    }),
  )
  await writeFile(join(plugin, 'index.html'), '<html><head></head><body>Fast exit</body></html>')
  const homeStore = createInMemoryPersistenceStore()
  const state = createMinimalState(localRoot, 'project', 'space')
  state.workspaces.push(
    ...createMinimalState(localRoot, 'mountless-project', 'mountless-space').workspaces,
  )
  await homeStore.writeAppState(state)

  const startWorker = async (
    name: 'home' | 'remote',
    approvedRoot: string,
    processEngine: FakeTerminalProcessEngine,
    store = createInMemoryPersistenceStore(),
  ) => {
    const approvedWorkspaces = createApprovedWorkspaceStoreForPath(
      join(root, `${name}-approved.json`),
    )
    await approvedWorkspaces.registerRoot(approvedRoot)
    const runtime = createControlSurfaceHttpRuntime({
      userDataPath: join(root, `${name}-profile`),
      token: `${name}-token`,
      approvedWorkspaces,
      createPersistenceStore: async () => store,
      ptyRuntime: createHeadlessPtyRuntime({
        processEngine,
        sessionObservation: createAgentSessionObservation(),
      }),
    })
    await runtime.ready
    const { port } = await runtime.listen({
      hostname: '127.0.0.1',
      bindHostname: '127.0.0.1',
      port: 0,
      role: 'private',
      enableWebShell: false,
      webUiPasswordHash: null,
    }).ready
    return { runtime, port }
  }
  const remote = await startWorker('remote', remoteRoot, remoteEngine)
  const home = await startWorker(
    'home',
    localRoot,
    engineThatExitsBeforeSpawnResolves('home'),
    homeStore,
  )
  const call = async <T>(
    id: string,
    payload: unknown,
    kind: 'command' | 'query' = 'command',
    clientFeatures?: ControlSurfaceClientFeatures,
  ): Promise<T> => {
    const { data } = await invoke(`http://127.0.0.1:${home.port}`, 'home-token', {
      kind,
      id,
      payload,
      clientFeatures,
    })
    const result = data as { ok: boolean; value: T; error?: unknown }
    if (!result.ok) {
      throw new Error(JSON.stringify(result.error))
    }
    return result.value
  }
  await call('mount.create', { projectId: 'project', endpointId: 'local', rootPath: localRoot })
  const { endpoint } = await call<{ endpoint: { endpointId: string } }>('endpoint.register', {
    hostname: '127.0.0.1',
    port: await portToRemote(remote.port),
    token: 'remote-token',
    displayName: 'Remote',
  })
  const { mount } = await call<{ mount: { mountId: string } }>('mount.create', {
    projectId: 'project',
    endpointId: endpoint.endpointId,
    rootPath: remoteRoot,
  })
  Object.assign(state.workspaces[0].spaces[0], {
    directoryPath: remoteRoot,
    targetMountId: mount.mountId,
  })
  await homeStore.writeAppState(state)
  const openPluginView = async () => {
    await call('plugin.install', { directory: plugin })
    const { viewId } = await call<{ viewId: string }>('plugin.view.open', {
      pluginId: 'fast-exit',
      nodeId: 'node',
      workspaceId: 'project',
    })
    return <T>(operation: string, payload: unknown) =>
      call<T>('plugin.host.request', { viewId, operation, payload })
  }
  return {
    call,
    localRoot,
    remoteRoot,
    remoteMountId: mount.mountId,
    openPluginView,
    dispose: async () => {
      await Promise.all([home.runtime.dispose(), remote.runtime.dispose()])
      await rm(root, { recursive: true, force: true })
    },
  }
}
