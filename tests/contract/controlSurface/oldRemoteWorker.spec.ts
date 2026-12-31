// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { startWorkerOfVersion, type WorkerOfVersion } from '../../support/workerOfVersion'
import { toFileUri } from '../../../src/contexts/filesystem/domain/fileUri'
import { startServer } from './mountSymlinkedRoot.testUtils'

type Home = Awaited<ReturnType<typeof startServer>>

let home: Home
let remote: WorkerOfVersion

afterEach(async () => {
  await home.dispose()
  await remote.close()
})

interface Answer {
  value: {
    endpoint: { endpointId: string }
    mount: { mountId: string }
    endpoints: Array<{ endpoint: { endpointId: string } }>
  }
}

async function homeWithMountOn(version: string) {
  home = await startServer('home')
  remote = await startWorkerOfVersion(version)
  const { hostname, port, token } = remote.connection
  const registered = (await home.invoke({
    kind: 'command',
    id: 'endpoint.register',
    payload: { hostname, port, token, displayName: 'Studio' },
  })) as Answer
  const { endpointId } = registered.value.endpoint
  const mounted = (await home.invoke({
    kind: 'command',
    id: 'mount.create',
    payload: { projectId: randomUUID(), endpointId, rootPath: '/srv/project' },
  })) as Answer
  return { endpointId, mountId: mounted.value.mount.mountId }
}

describe('a project on a Worker that is too old', () => {
  it('is refused before any work, and works as soon as that Worker is updated', async () => {
    const { endpointId, mountId } = await homeWithMountOn('0.5.3')
    const uri = toFileUri('/srv/project')
    const work = [
      { kind: 'command' as const, id: 'pty.spawnInMount', payload: { mountId } },
      {
        kind: 'query' as const,
        id: 'filesystem.readDirectoryInMount',
        payload: { mountId, uri },
      },
      { kind: 'query' as const, id: 'endpoint.homeDirectory', payload: { endpointId } },
    ]
    for (const request of work) {
      // eslint-disable-next-line no-await-in-loop -- one after the other
      const answer = await home.invoke(request)
      expect(answer, request.id).toMatchObject({
        ok: false,
        error: {
          code: 'common.protocol_incompatible',
          details: {
            reason: 'worker_too_old',
            worker: 'Studio',
            workerVersion: '0.5.3',
            oldestVersion: '0.6.0',
          },
        },
      })
    }
    expect(new Set(remote.operations())).toEqual(new Set(['system.capabilities']))

    remote.worker.appVersion = '0.6.0'
    await home.invoke(work[0]!)
    expect(remote.operations()).toContain('pty.spawn')
  })

  it('is shown as not usable in the list of endpoints, with the reason', async () => {
    const { endpointId } = await homeWithMountOn('0.5.3')
    await home.invoke({ kind: 'command', id: 'endpoint.prepare', payload: { endpointId } })
    const list = (await home.invoke({
      kind: 'query',
      id: 'endpoint.overview.list',
      payload: null,
    })) as Answer
    const studio = list.value.endpoints.find(item => item.endpoint.endpointId === endpointId)
    expect(studio).toMatchObject({
      status: 'version_mismatch',
      error: { details: { reason: 'worker_too_old', workerVersion: '0.5.3' } },
    })
  })
})
