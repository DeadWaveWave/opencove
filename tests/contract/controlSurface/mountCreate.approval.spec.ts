// @vitest-environment node

import { mkdtemp, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { registerControlSurfaceHttpServer } from '../../../src/app/main/controlSurface/controlSurfaceHttpServer'
import { createApprovedWorkspaceStoreForPath } from '../../../src/contexts/workspace/infrastructure/approval/ApprovedWorkspaceStoreCore'
import { createApprovedRootsAdoptionMarker } from '../../../src/contexts/workspace/infrastructure/approval/ApprovedRootsAdoption'
import { createPersistedWorkspaceApprovalGate } from '../../../src/contexts/workspace/infrastructure/approval/PersistedWorkspaceApproval'
import {
  createInMemoryPersistenceStore,
  disposeAndCleanup,
  invoke,
} from './controlSurfaceHttpServer.sessionStreaming.testUtils'

// #889: mount repair re-creates a project's mount without a click, so it must not approve the
// root. The wizard, the mount manager and the CLI keep approving (default).

async function startServer(
  approvedWorkspaces: Parameters<typeof registerControlSurfaceHttpServer>[0]['approvedWorkspaces'],
) {
  const userDataPath = await mkdtemp(join(tmpdir(), 'opencove-mount-approval-'))
  const connectionFileName = 'control-surface.mount-approval.test.json'
  const server = registerControlSurfaceHttpServer({
    userDataPath,
    hostname: '127.0.0.1',
    port: 0,
    token: 'home-token',
    connectionFileName,
    approvedWorkspaces,
    createPersistenceStore: async () => createInMemoryPersistenceStore(),
    ptyRuntime: {
      spawnSession: async () => ({ sessionId: randomUUID() }),
      write: () => undefined,
      resize: () => undefined,
      kill: () => undefined,
      onData: () => () => undefined,
      onExit: () => () => undefined,
    },
  })
  const info = await server.ready
  const baseUrl = `http://${info.hostname}:${info.port}`
  const dispose = async () =>
    await disposeAndCleanup({
      server,
      userDataPath,
      connectionFilePath: resolve(userDataPath, connectionFileName),
      baseUrl,
    })
  return { baseUrl, userDataPath, dispose }
}

const createMount = async (baseUrl: string, rootPath: string, extra: object = {}) =>
  await invoke(baseUrl, 'home-token', {
    kind: 'command',
    id: 'mount.create',
    payload: { projectId: randomUUID(), endpointId: 'local', rootPath, name: 'P', ...extra },
  })

describe('mount.create approval (#889)', () => {
  it('V12: approve:false creates the mount and approves nothing', async () => {
    const userData = await realpath(await mkdtemp(join(tmpdir(), 'opencove-mount-approval-ud-')))
    const root = await realpath(await mkdtemp(join(tmpdir(), 'opencove-mount-approval-root-')))
    const approved = createApprovedWorkspaceStoreForPath(join(userData, 'approved.json'))
    const { baseUrl, dispose } = await startServer(approved)
    try {
      const response = await createMount(baseUrl, root, { approve: false })

      expect(response.status, JSON.stringify(response.data)).toBe(200)
      expect(response.data.value.mount.rootPath).toBe(root)
      expect(await approved.isPathApproved(root)).toBe(false)
    } finally {
      await dispose()
    }
  })

  it('V12: the default still approves the root', async () => {
    const userData = await realpath(await mkdtemp(join(tmpdir(), 'opencove-mount-approval-ud-')))
    const root = await realpath(await mkdtemp(join(tmpdir(), 'opencove-mount-approval-root-')))
    const approved = createApprovedWorkspaceStoreForPath(join(userData, 'approved.json'))
    const { baseUrl, dispose } = await startServer(approved)
    try {
      expect((await createMount(baseUrl, root)).status).toBe(200)
      expect(await approved.isPathApproved(root)).toBe(true)

      const other = await realpath(await mkdtemp(join(tmpdir(), 'opencove-mount-approval-o-')))
      expect((await createMount(baseUrl, other, { approve: true })).status).toBe(200)
      expect(await approved.isPathApproved(other)).toBe(true)
    } finally {
      await dispose()
    }
  })

  it.each([
    { order: 'repair before adoption', repairFirst: true },
    { order: 'adoption before repair', repairFirst: false },
  ])('L4: a legacy root ends up approved when $order', async ({ repairFirst }) => {
    const userData = await realpath(await mkdtemp(join(tmpdir(), 'opencove-mount-approval-ud-')))
    const root = await realpath(await mkdtemp(join(tmpdir(), 'opencove-mount-approval-root-')))
    const storePath = join(userData, 'approved-workspaces.json')
    let releaseState: () => void = () => undefined
    const stateGate = new Promise<void>(res => {
      releaseState = res
    })
    const gate = createPersistedWorkspaceApprovalGate({
      approvedWorkspaces: createApprovedWorkspaceStoreForPath(storePath),
      adoption: createApprovedRootsAdoptionMarker({
        markerPath: join(userData, 'approved-roots-adoption.json'),
        storePath,
      }),
      readAppState: async () => {
        await stateGate
        return {
          activeWorkspaceId: 'w',
          workspaces: [{ id: 'w', name: 'W', path: root, nodes: [] }],
        }
      },
    })
    const { baseUrl, dispose } = await startServer(gate.approvedWorkspaces)
    try {
      if (repairFirst) {
        expect((await createMount(baseUrl, root, { approve: false })).status).toBe(200)
        releaseState()
        await gate.ready
      } else {
        releaseState()
        await gate.ready
        expect((await createMount(baseUrl, root, { approve: false })).status).toBe(200)
      }

      expect(await gate.approvedWorkspaces.isPathApproved(root)).toBe(true)
    } finally {
      releaseState()
      await dispose()
    }
  })
})
