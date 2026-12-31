import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CanvasNodeDetailDto } from '../../../src/shared/contracts/dto'
import { createMinimalState } from './controlSurfaceHttpServer.sessionStreaming.testUtils'
import { createFastExitWorkers } from './fastExitWorkers.testUtils'

// `terminal restart` starts the new terminal beside the old one. A terminal can be moved to a Space on
// another computer when the folder has the same path there, so node.get says on which Worker it runs.

let workers: Awaited<ReturnType<typeof createFastExitWorkers>>

beforeEach(async () => {
  workers = await createFastExitWorkers()
})

afterEach(async () => {
  await workers.dispose()
})

describe('the Worker of a terminal', () => {
  it('is told by node.get, also after a move to the same path on another computer', async () => {
    const here = await workers.call<{ mount: { mountId: string } }>('mount.create', {
      projectId: 'project',
      endpointId: 'local',
      rootPath: workers.remoteRoot,
    })
    const state = createMinimalState(workers.localRoot, 'project', 'space')
    const [space] = state.workspaces[0]!.spaces
    const spaces = [
      {
        ...space,
        directoryPath: workers.remoteRoot,
        targetMountId: workers.remoteMountId,
        rect: { x: 0, y: 0, width: 4000, height: 4000 },
      },
      {
        ...space,
        id: 'space-here',
        name: 'Here',
        directoryPath: workers.remoteRoot,
        targetMountId: here.mount.mountId,
        rect: { x: 5000, y: 0, width: 4000, height: 4000 },
      },
    ]
    Object.assign(state.workspaces[0]!, { spaces })
    const { revision } = await workers.call<{ revision: number }>('sync.state', null, 'query')
    await workers.call('sync.writeState', { state, baseRevision: revision })

    const create = async (near?: string) =>
      (
        await workers.call<{ node: CanvasNodeDetailDto }>('node.create', {
          kind: 'terminal',
          ...(near
            ? { near: { nodeId: near, target: 'reference-container' } }
            : { space: { kind: 'spaceId', spaceId: 'space' } }),
          data: { command: 'true', shell: '/bin/sh' },
        })
      ).node
    const { endpoints } = await workers.call<{ endpoints: Array<{ endpointId: string }> }>(
      'endpoint.list',
      null,
      'query',
    )
    const remote = endpoints.find(endpoint => endpoint.endpointId !== 'local')!.endpointId

    const old = await create()
    expect(old.data).toMatchObject({ kind: 'terminal', endpointId: remote })
    await workers.call('node.move', {
      nodeIds: [old.id],
      to: { kind: 'space', spaceId: 'space-here' },
    })
    const { node: moved } = await workers.call<{ node: CanvasNodeDetailDto }>(
      'node.get',
      { nodeId: old.id },
      'query',
    )
    expect(moved).toMatchObject({ spaceId: 'space-here', data: { endpointId: remote } })

    const next = await create(old.id)
    expect(next).toMatchObject({
      spaceId: 'space-here',
      data: { executionDirectory: workers.remoteRoot, endpointId: 'local' },
    })
  })
})
