import { describe, expect, it, vi } from 'vitest'
import { updateWorkspacesWithTerminalGeometry } from '../../../src/app/renderer/shell/hooks/updateWorkspacesWithTerminalGeometry'
import { recordTerminalGeometries } from '../../../src/contexts/workspace/application/nodeControl/nodeTerminalGeometry'
import type {
  NodeControlAppState,
  NodeControlAppStateStore,
} from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import type { WorkspaceState } from '../../../src/contexts/workspace/presentation/renderer/types'
import { PERSISTED_WORKSPACE_NODE_KINDS } from '../../../src/shared/contracts/persistedAppState'
import { nodeKindHostsPtySession } from '../../../src/shared/contracts/nodeKindDescriptors'

const OWNERS = ['terminal', 'agent']
const OTHERS = [
  ...PERSISTED_WORKSPACE_NODE_KINDS.filter(kind => !OWNERS.includes(kind)),
  'x-plugin',
]

describe('terminal geometry only reaches nodes that own a PTY session (#913)', () => {
  it('names exactly the terminal and agent kinds as session owners', () => {
    expect(
      [...PERSISTED_WORKSPACE_NODE_KINDS, 'x-plugin', 'constructor'].filter(
        nodeKindHostsPtySession,
      ),
    ).toEqual(OWNERS)
  })

  describe('renderer updater', () => {
    const workspaces = (sessionId: string | null) =>
      [
        {
          nodes: [...OWNERS, ...OTHERS].map(kind => ({
            id: kind,
            data: { kind, sessionId, terminalGeometry: null },
          })),
        },
      ] as unknown as WorkspaceState[]
    const written = (result: ReturnType<typeof updateWorkspacesWithTerminalGeometry>) =>
      result.nextWorkspaces[0].nodes.filter(node => node.data.terminalGeometry).map(node => node.id)

    it('never writes a note, website, task or plugin node that carries a session id', () => {
      const result = updateWorkspacesWithTerminalGeometry({
        workspaces: workspaces('s-1'),
        sessionId: 's-1',
        cols: 100,
        rows: 30,
      })
      expect(written(result)).toEqual(OWNERS)
    })

    it.each(['', '   '])('writes nothing for the blank session id %j', blank => {
      for (const held of [blank, null, 's-1']) {
        const result = updateWorkspacesWithTerminalGeometry({
          workspaces: workspaces(held),
          sessionId: blank,
          cols: 100,
          rows: 30,
        })
        expect(result.didChange).toBe(false)
        expect(written(result)).toEqual([])
      }
    })
  })

  describe('Worker recorder', () => {
    const setup = (sessionId: string | null) => {
      let state = {
        formatVersion: 1,
        activeWorkspaceId: 'w',
        settings: {},
        workspaces: [
          {
            id: 'w',
            nodes: [...OWNERS, ...OTHERS].map(kind => ({ id: kind, kind, sessionId })),
          },
        ],
      } as unknown as NodeControlAppState
      const store: NodeControlAppStateStore = {
        readAppState: async () => structuredClone(state),
        readAppStateRevision: async () => 1,
        writeAppState: vi.fn(async next => {
          state = structuredClone(next)
          return { ok: true, level: 'full', bytes: 1, revision: 2 }
        }),
      }
      return {
        store,
        written: () =>
          (state.workspaces[0].nodes as { id: string; terminalGeometry?: unknown }[])
            .filter(node => node.terminalGeometry)
            .map(node => node.id),
      }
    }

    it('never writes a non-session kind that carries a session id', async () => {
      const t = setup('s-1')
      const outcomes = await recordTerminalGeometries({
        store: t.store,
        records: [{ sessionId: 's-1', cols: 100, rows: 30 }],
      })
      expect(t.written()).toEqual(OWNERS)
      expect(outcomes).toEqual([{ sessionId: 's-1', outcome: 'recorded' }])
    })

    it.each(['', '   '])('writes nothing for the blank session id %j', async blank => {
      const t = setup(blank)
      const outcomes = await recordTerminalGeometries({
        store: t.store,
        records: [{ sessionId: blank, cols: 100, rows: 30 }],
      })
      expect(t.written()).toEqual([])
      expect(t.store.writeAppState).not.toHaveBeenCalled()
      expect(outcomes).toEqual([{ sessionId: blank, outcome: 'no_bound_node' }])
    })
  })
})
