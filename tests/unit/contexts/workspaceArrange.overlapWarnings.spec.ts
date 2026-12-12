import { describe, expect, it } from 'vitest'
import { normalizePersistedAppState } from '../../../src/shared/sync/persistedAppStateStorage'
import { arrangeCanvasForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlArrange'
import type {
  NodeControlAppState,
  NodeControlAppStateStore,
} from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import type { CanvasArrangeInput } from '../../../src/shared/contracts/dto/canvasArrange'

const PROJECT_ID = 'project-1'
type Rect = { x: number; y: number; width: number; height: number }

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

/** A small root Space "Research" crowded with notes, a loose note and a Space beside it. */
function crowdedRoot() {
  return state(
    [
      space('research', 'Research', { x: 0, y: 0, width: 400, height: 300 }, ['a', 'b', 'c']),
      space('other', 'Other', { x: 0, y: 340, width: 400, height: 300 }, ['o']),
    ],
    [
      note('a', 'Alpha', 24, 24),
      note('b', 'Beta', 50, 50),
      note('c', 'Gamma', 76, 76),
      note('o', 'Omega', 24, 364),
      note('loose', 'Sources', 440, 24),
    ],
  )
}

describe('canvas.arrange reports what a grown Space now overlaps', () => {
  it('names the root node and the sibling Space a grown root Space now overlaps', async () => {
    const result = await arrange(crowdedRoot(), { spaceId: 'research' })
    const dry = await arrange(crowdedRoot(), { spaceId: 'research', dryRun: true })

    expect(result.changed).toBe(true)
    expect(result.warnings).toEqual(expect.arrayContaining(['space_covers_node']))
    expect(result.overlaps).toContainEqual({
      spaceId: 'research',
      spaceName: 'Research',
      parentSpaceId: null,
      with: { kind: 'node', id: 'loose', name: 'Sources', nodeKind: 'note' },
    })
    expect(result.warnings).toContain('space_overlap')
    expect(result.overlaps).toContainEqual({
      spaceId: 'research',
      spaceName: 'Research',
      parentSpaceId: null,
      with: { kind: 'space', id: 'other', name: 'Other' },
    })
    expect(new Set(result.warnings).size).toBe(result.warnings.length)
    // A dry run reports the same.
    expect({ warnings: dry.warnings, overlaps: dry.overlaps }).toEqual({
      warnings: result.warnings,
      overlaps: result.overlaps,
    })
  })

  it('names the parent node a grown child Space now covers', async () => {
    const initial = state(
      [
        space('parent', 'Research', { x: 0, y: 0, width: 2000, height: 2000 }, ['p']),
        space(
          'child',
          'Later',
          { x: 24, y: 24, width: 400, height: 300 },
          ['a', 'b', 'c'],
          'parent',
        ),
      ],
      [
        note('p', 'Sources', 460, 48),
        note('a', 'Alpha', 48, 48),
        note('b', 'Beta', 60, 60),
        note('c', 'Gamma', 72, 72),
      ],
    )
    const result = await arrange(initial, { spaceId: 'child' })

    expect(result.warnings).toContain('space_covers_node')
    expect(result.overlaps).toContainEqual({
      spaceId: 'child',
      spaceName: 'Later',
      parentSpaceId: 'parent',
      with: { kind: 'node', id: 'p', name: 'Sources', nodeKind: 'note' },
    })
  })

  it('reports nothing for an overlap the canvas already had', async () => {
    const initial = state(
      [space('research', 'Research', { x: 0, y: 0, width: 1400, height: 1000 }, ['a', 'b'])],
      [note('a', 'Alpha', 24, 24), note('b', 'Beta', 500, 500), note('loose', 'Sources', 50, 60)],
    )
    const result = await arrange(initial, { spaceId: 'research' })

    expect(result.changed).toBe(true)
    expect(result.warnings).toEqual([])
    expect(result).not.toHaveProperty('overlaps')
  })

  it('reports nothing when the whole canvas is arranged', async () => {
    const result = await arrange(crowdedRoot(), {})

    expect(result.changed).toBe(true)
    expect(result.warnings).toEqual([])
    expect(result).not.toHaveProperty('overlaps')
  })
})
