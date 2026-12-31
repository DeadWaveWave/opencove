import { vi } from 'vitest'
import { fixture, now } from '../../unit/contexts/nodeControlTask.fixture'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerNodeControlHandlers } from '../../../src/app/main/controlSurface/handlers/nodeControlHandlers'
import { createControlSurfaceHttpServerContext } from '../../../src/app/main/controlSurface/controlSurfaceHttpServerContext'
import { SessionGrantRegistry } from '../../../src/app/main/controlSurface/http/sessionGrantRegistry'
import type { GrantControl } from '../../../src/app/main/controlSurface/http/sessionGrantControlLevel'
import type { PersistenceStore } from '../../../src/platform/persistence/sqlite/PersistenceStore'
import type { NodeLineageRecord } from '../../../src/contexts/workspace/domain/nodeLineage'

/**
 * The Worker's handlers over one task and five agents. The grant belongs to `self`, which started
 * `child`, which started `grandchild`; `sibling` and `unrelated` are outside its creation tree.
 */
export function setup() {
  const f = fixture()
  const rows = new Map<string, NodeLineageRecord>([
    ['self', { nodeId: 'self', spawnedBy: 'root', rootNodeId: 'root', lineageDepth: 2 }],
    ['child', { nodeId: 'child', spawnedBy: 'self', rootNodeId: 'root', lineageDepth: 3 }],
    [
      'grandchild',
      { nodeId: 'grandchild', spawnedBy: 'child', rootNodeId: 'root', lineageDepth: 4 },
    ],
    ['sibling', { nodeId: 'sibling', spawnedBy: 'root', rootNodeId: 'root', lineageDepth: 2 }],
  ])
  f.store.nodeLineage = {
    readMany: vi.fn(
      async (ids: readonly string[]) =>
        new Map<string, NodeLineageRecord>(
          ids.flatMap(id => (rows.has(id) ? [[id, rows.get(id)!] as const] : [])),
        ),
    ),
  }
  f.advance(s => {
    for (const id of ['self', 'child', 'grandchild', 'sibling', 'unrelated']) {
      s.workspaces[0].nodes.push({
        ...structuredClone(s.workspaces[0].nodes[0]),
        id,
        kind: 'agent',
        agent: { taskId: null },
      })
      s.workspaces[0].spaces[0].nodeIds.push(id)
    }
  })
  const surface = createControlSurface()
  registerNodeControlHandlers(surface, {
    topology: {} as Parameters<typeof registerNodeControlHandlers>[1]['topology'],
    getPersistenceStore: async () => f.store as unknown as PersistenceStore,
  })
  const base = createControlSurfaceHttpServerContext({
    enableWebShell: false,
    ptyProtocolVersion: 1,
    replayWindowMaxBytes: 10,
  })
  const { grant } = new SessionGrantRegistry(() => true).issue(
    { projectId: 'project', spaceId: 'space', nodeId: 'self', sessionId: 'session' },
    now,
  )
  const invoke = (id: string, payload: unknown, user = false, assertActive?: () => void) =>
    surface.invoke(
      {
        ...base,
        assertActive,
        ...(user ? {} : { requestAuth: { kind: 'session-grant' as const, grant } }),
      },
      { kind: 'command', id, payload },
    )
  const invokeAs = (control: GrantControl, id: string, payload: unknown) =>
    surface.invoke(
      { ...base, requestAuth: { kind: 'session-grant' as const, grant, control } },
      { kind: 'command', id, payload },
    )
  const invokeAt = (level: 'operator' | 'collaborator', id: string, payload: unknown) =>
    invokeAs({ level, setting: level, hostsAgent: true }, id, payload)
  return { ...f, rows, invoke, invokeAs, invokeAt }
}
