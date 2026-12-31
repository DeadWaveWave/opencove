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

async function homeWithMountOn(version: string, projectId: string = randomUUID()) {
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
    payload: { projectId, endpointId, rootPath: '/srv/project' },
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

  it('tells its windows why they do not start, and keeps their sessions for later', async () => {
    const { endpointId, mountId } = await homeWithMountOn('0.5.3', 'project-1')
    const directory = { executionDirectory: '/srv/project', expectedDirectory: '/srv/project' }
    const window = {
      position: { x: 0, y: 0 },
      width: 520,
      height: 360,
      workerBinding: { endpointId, mountId },
      ...directory,
    }
    const agent = {
      provider: 'codex',
      prompt: 'hello',
      launchMode: 'resume',
      resumeSessionId: 'conversation-1',
      resumeSessionIdVerified: true,
      directoryMode: 'workspace',
      ...directory,
    }
    await home.invoke({
      kind: 'command',
      id: 'sync.writeState',
      payload: {
        state: {
          formatVersion: 1,
          activeWorkspaceId: 'project-1',
          settings: {},
          workspaces: [
            {
              id: 'project-1',
              name: 'project-1',
              path: '/srv/project',
              viewport: { x: 0, y: 0, zoom: 1 },
              activeSpaceId: null,
              spaces: [],
              nodes: [
                { ...window, id: 'terminal-1', kind: 'terminal', title: 'sh' },
                { ...window, id: 'agent-1', kind: 'agent', title: 'a', status: 'running', agent },
              ],
            },
          ],
        },
      },
    })
    const answer = (await home.invoke({
      kind: 'command',
      id: 'session.prepareOrRevive',
      payload: { workspaceId: 'project-1' },
    })) as { value: { nodes: Array<Record<string, unknown>> } }
    const refused = {
      sessionId: '',
      lastError: expect.stringContaining('The Worker Studio runs OpenCove 0.5.3.'),
      recoveryIssue: null,
      refusal: { details: { reason: 'worker_too_old', worker: 'Studio', workerVersion: '0.5.3' } },
      workerBinding: { endpointId, mountId },
    }
    expect(answer.value.nodes).toHaveLength(2)
    expect(answer.value.nodes[0]).toMatchObject({ nodeId: 'terminal-1', ...refused })
    expect(answer.value.nodes[1]).toMatchObject({
      nodeId: 'agent-1',
      status: 'standby',
      agent: { resumeSessionId: 'conversation-1', resumeSessionIdVerified: true },
      ...refused,
    })
    expect(new Set(remote.operations())).toEqual(new Set(['system.capabilities']))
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
