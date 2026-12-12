import { describe, expect, it, vi } from 'vitest'
import { normalizePersistedAppState } from '../../../src/shared/sync/persistedAppStateStorage'
import { arrangeCanvasForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlArrange'
import type {
  NodeControlAppState,
  NodeControlAppStateStore,
} from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import type { CanvasArrangeInput } from '../../../src/shared/contracts/dto/canvasArrange'

// The room-maker finds room on every real canvas tried so far: stub it to reach the fallback.
vi.mock(
  '../../../src/contexts/workspace/application/nodeControl/nodeControlArrangeRoom',
  async importOriginal => ({
    ...(await importOriginal<object>()),
    makeRoomForArrangedChildSpace: () => null,
  }),
)

const PROJECT_ID = 'project-1'
type Rect = { x: number; y: number; width: number; height: number }

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

function note(id: string, title: string, x: number, y: number) {
  return {
    id,
    title,
    kind: 'note',
    position: { x, y },
    width: 300,
    height: 200,
    sessionId: null,
    status: null,
    startedAt: null,
    endedAt: null,
    exitCode: null,
    lastError: null,
    scrollback: null,
    agent: null,
    task: { text: '' },
  }
}

function space(
  id: string,
  name: string,
  rect: Rect,
  nodeIds: string[],
  parentSpaceId: string | null = null,
) {
  return { id, name, directoryPath: '/repo', labelColor: null, nodeIds, rect, parentSpaceId }
}

function state(spaces: unknown[], nodes: unknown[]): NodeControlAppState {
  return normalizePersistedAppState({
    formatVersion: 1,
    activeWorkspaceId: PROJECT_ID,
    workspaces: [
      {
        id: PROJECT_ID,
        name: 'Progress',
        path: '/repo',
        worktreesRoot: '/repo',
        pullRequestBaseBranchOptions: [],
        spaceArchiveRecords: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        isMinimapVisible: true,
        activeSpaceId: null,
        spaces,
        nodes,
      },
    ],
    settings: {},
  })!
}

async function arrange(initial: NodeControlAppState, input: Omit<CanvasArrangeInput, 'projectId'>) {
  let current = initial
  let revision = 1
  const store: NodeControlAppStateStore = {
    readAppState: async () => current,
    readAppStateRevision: async () => revision,
    writeAppState: async next => {
      current = next
      revision += 1
      return { ok: true, level: 'full', revision }
    },
  }
  return arrangeCanvasForNodeControl({
    store,
    input: { ...(input.spaceId ? {} : { projectId: PROJECT_ID }), ...input },
  })
}

/** A child Space "Later" inside "Main", next to Main's own note "Shell". */
function nested(childRect: Rect) {
  return state(
    [
      space('main', 'Main', { x: 0, y: 0, width: 2000, height: 1200 }, ['shell']),
      space('later', 'Later', childRect, ['a', 'b', 'c'], 'main'),
    ],
    [
      note('shell', 'Shell', 1500, 40),
      note('a', 'Alpha', 60, 60),
      note('b', 'Beta', 80, 80),
      note('c', 'Gamma', 100, 100),
    ],
  )
}

describe('canvas.arrange without room to grow a child Space (space_no_room)', () => {
  it('arranges inside the kept size, draws over nothing and says so', async () => {
    const initial = nested({ x: 24, y: 24, width: 1100, height: 700 })
    const result = await arrange(initial, { spaceId: 'later' })

    expect(result.warnings).toContain('space_no_room')
    expect(result.changed).toBe(true)
    // The Space keeps its rectangle; only its own windows move, inside it.
    expect(result.spaces).toEqual([])
    const kept = { x: 24, y: 24, width: 1100, height: 700 }
    for (const row of result.nodes) {
      expect(['a', 'b', 'c']).toContain(row.id)
      expect(row.to.x).toBeGreaterThanOrEqual(kept.x)
      expect(row.to.y).toBeGreaterThanOrEqual(kept.y)
      expect(row.to.x + row.to.width).toBeLessThanOrEqual(kept.x + kept.width)
      expect(row.to.y + row.to.height).toBeLessThanOrEqual(kept.y + kept.height)
      expect(rectsOverlap(row.to, { x: 1500, y: 40, width: 300, height: 200 })).toBe(false)
    }
    expect(result).not.toHaveProperty('overlaps')
  })

  it('changes nothing when the content does not fit the kept size either', async () => {
    const initial = nested({ x: 24, y: 24, width: 340, height: 250 })
    const result = await arrange(initial, { spaceId: 'later' })

    expect(result).toMatchObject({
      changed: false,
      nodes: [],
      spaces: [],
      warnings: ['space_no_room'],
    })
  })
})
