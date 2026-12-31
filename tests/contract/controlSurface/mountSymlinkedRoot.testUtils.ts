import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { vi } from 'vitest'
import { registerControlSurfaceHttpServer } from '../../../src/app/main/controlSurface/controlSurfaceHttpServer'
import * as http from '../../../src/app/main/controlSurface/remote/controlSurfaceHttpClient'
import { toFileUri } from '../../../src/contexts/filesystem/domain/fileUri'
import { createApprovedWorkspaceStoreForPath } from '../../../src/contexts/workspace/infrastructure/approval/ApprovedWorkspaceStoreCore'
import type { MountDto } from '../../../src/shared/contracts/dto'
import {
  createInMemoryPersistenceStore,
  disposeAndCleanup,
  invoke,
} from './controlSurfaceHttpServer.sessionStreaming.testUtils'

type InvokeRequest = { kind: 'query' | 'command'; id: string; payload: unknown }

/** One real Worker with its own token and data folder; `store` replaces parts of its storage. */
export async function startServer(
  label: string,
  store: Partial<ReturnType<typeof createInMemoryPersistenceStore>> = {},
  spawnSession = async () => ({ sessionId: randomUUID() as string }),
) {
  const token = `${label}-token`
  const userDataPath = await mkdtemp(join(tmpdir(), `opencove-symlinked-root-${label}-`))
  const connectionFileName = 'control-surface.symlinked-root.test.json'
  const server = registerControlSurfaceHttpServer({
    userDataPath,
    hostname: '127.0.0.1',
    port: 0,
    token,
    connectionFileName,
    approvedWorkspaces: createApprovedWorkspaceStoreForPath(
      resolve(userDataPath, 'approved-workspaces.json'),
    ),
    createPersistenceStore: async () => ({ ...createInMemoryPersistenceStore(), ...store }),
    ptyRuntime: {
      spawnSession,
      write: () => undefined,
      resize: () => undefined,
      kill: () => undefined,
      onData: () => () => undefined,
      onExit: () => () => undefined,
    },
  })
  const info = await server.ready
  const baseUrl = `http://${info.hostname}:${info.port}`
  return {
    userDataPath,
    port: info.port,
    token,
    invoke: async (request: InvokeRequest) => (await invoke(baseUrl, token, request)).data,
    dispose: async () =>
      await disposeAndCleanup({
        server,
        userDataPath,
        connectionFilePath: resolve(userDataPath, connectionFileName),
        baseUrl,
      }),
  }
}

/**
 * Two real Workers and a project folder that is a real symlink:
 *
 *   <base>/home -> <base>/data        the mount root is <base>/home/project
 *   <base>/data/project/escape -> <base>/data/outside
 */
export async function startSymlinkedRootFixture() {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'opencove-symlinked-root-')))
  const data = join(base, 'data')
  const link = join(base, 'home')
  const root = join(link, 'project')
  const realRoot = join(data, 'project')
  await mkdir(join(realRoot, 'docs'), { recursive: true })
  await mkdir(join(data, 'outside'))
  await writeFile(join(data, 'outside', 'secret.md'), 'secret')
  await writeFile(join(realRoot, 'README.md'), 'readme')
  await symlink(data, link)
  await symlink(join(data, 'outside'), join(realRoot, 'escape'))
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.email=dev@example.com',
        '-c',
        'user.name=Dev',
        '-c',
        'commit.gpgsign=false',
      ].concat(args),
      { cwd: realRoot, stdio: 'pipe' },
    )
  git('init', '-b', 'main')
  git('add', 'README.md')
  git('commit', '-m', 'init')

  const home = await startServer('home')
  const remote = await startServer('remote')
  /** Every request Home sends to the other Worker, as it leaves Home. */
  const forwarded: InvokeRequest[] = []
  const state = {
    /** The Worker answers like one from before the operation existed. */
    remoteLacksCanonicalPath: false,
    /** Holds back Home's request to approve a root until it settles. */
    approval: Promise.resolve(),
  }
  const sendRequest = http.invokeControlSurface
  const spy = vi
    .spyOn(http, 'invokeControlSurface')
    .mockImplementation(async (endpoint, request, options) => {
      forwarded.push(request as InvokeRequest)
      if (request.id === 'workspace.approveRoot') {
        await state.approval
      }
      return await sendRequest(
        endpoint,
        state.remoteLacksCanonicalPath && request.id === 'filesystem.canonicalPath'
          ? { ...request, id: 'filesystem.canonicalPath.absent' }
          : request,
        options,
      )
    })

  const registered = await home.invoke({
    kind: 'command',
    id: 'endpoint.register',
    payload: { hostname: '127.0.0.1', port: remote.port, token: remote.token },
  })
  const remoteEndpointId = registered.value.endpoint.endpointId as string

  const createMount = async (
    endpointId: string,
    rootPath = root,
    projectId = randomUUID(),
  ): Promise<MountDto> => {
    if (endpointId !== 'local') {
      // mount.create approves the root on the Worker in the background; the tests need it done.
      await remote.invoke({
        kind: 'command',
        id: 'workspace.approveRoot',
        payload: { path: rootPath },
      })
    }
    const created = await home.invoke({
      kind: 'command',
      id: 'mount.create',
      payload: { projectId, endpointId, rootPath, name: 'Project' },
    })
    return created.value.mount as MountDto
  }

  return {
    base,
    data,
    link,
    root,
    realRoot,
    home,
    remote,
    forwarded,
    state,
    remoteEndpointId,
    createMount,
    git,
    listMounts: async (projectId: string): Promise<MountDto[]> =>
      (await home.invoke({ kind: 'query', id: 'mount.list', payload: { projectId } })).value.mounts,
    uriIn: (directory: string) => (relativePath: string) =>
      toFileUri(relativePath ? join(directory, relativePath) : directory),
    dispose: async () => {
      spy.mockRestore()
      await home.dispose()
      await remote.dispose()
      await rm(base, { recursive: true, force: true })
    },
  }
}

export type SymlinkedRootFixture = Awaited<ReturnType<typeof startSymlinkedRootFixture>>
