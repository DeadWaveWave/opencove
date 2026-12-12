import { expect, it, vi } from 'vitest'
import { createNodeForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlUseCases'
import { convertNodeForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeConvert'
import type { NodeControlAppStateStore } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import {
  createInMemoryPersistenceStore,
  createMinimalState,
} from '../../contract/controlSurface/controlSurfaceHttpServer.sessionStreaming.testUtils'

it('a note created with a title keeps that title when it becomes a task', async () => {
  const store = createInMemoryPersistenceStore() as unknown as NodeControlAppStateStore
  await store.writeAppState(createMinimalState('/repo', 'project', 'space'))
  const now = new Date('2026-11-12T00:00:00.000Z')
  const created = await createNodeForNodeControl({
    store,
    now,
    runtime: { launchAgent: vi.fn(), spawnTerminal: vi.fn(), killSession: vi.fn() },
    locatorDeps: {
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
    },
    input: {
      kind: 'note',
      space: { kind: 'spaceId', spaceId: 'space' },
      title: 'Ideas',
      data: { text: '- dark mode\n- search across projects' },
    },
  })
  const converted = await convertNodeForNodeControl({
    store,
    now,
    input: { nodeId: created.node.id, to: 'task' },
  })
  expect(converted).toMatchObject({ changed: true, node: { kind: 'task', title: 'Ideas' } })
})
