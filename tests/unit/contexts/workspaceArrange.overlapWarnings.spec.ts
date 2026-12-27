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

  it('makes room in the parent when a grown child Space would cover its node', async () => {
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

    const dry = await arrange(initial, { spaceId: 'child', dryRun: true })

    // Like Create Child Space: the parent's node is pushed aside, nothing is drawn over it.
    expect(result.warnings).toEqual([])
    expect(result).not.toHaveProperty('overlaps')
    const pushed = result.nodes.find(node => node.id === 'p')!
    expect(pushed.to.x).toBeGreaterThan(pushed.from.x)
    const child = result.spaces.find(row => row.spaceId === 'child')!.to
    expect(rectsOverlap(child, pushed.to)).toBe(false)
    // Every changed Space row says what it was and what it becomes.
    expect(result.spaces.find(row => row.spaceId === 'child')).toMatchObject({
      name: 'Later',
      from: { x: 24, y: 24, width: 400, height: 300 },
      rect: child,
    })
    expect({ nodes: dry.nodes, spaces: dry.spaces }).toEqual({
      nodes: result.nodes,
      spaces: result.spaces,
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

describe('canvas.arrange measures a collapsed window as its card', () => {
  /** "Research" grown by arranging, with "Sources" left of it and reaching into its new rows. */
  async function sourcesBesideGrownSpace(collapsed: boolean) {
    const spaces = [
      space('research', 'Research', { x: 0, y: 0, width: 400, height: 300 }, ['a', 'b', 'c']),
    ]
    const notes = [
      note('a', 'Alpha', 24, 24),
      note('b', 'Beta', 50, 50),
      note('c', 'Gamma', 76, 76),
    ]
    const grown = (
      await arrange(state(spaces, notes), { spaceId: 'research', dryRun: true })
    ).spaces.find(row => row.spaceId === 'research')!.rect
    // Below the Space's old bottom edge, so any overlap is new. The 300px window reaches 20px
    // into the grown Space; the 252px card stops 28px short of it.
    expect(grown.y + grown.height).toBeGreaterThan(330)
    const sources = note('sources', 'Sources', grown.x - 280, 310)
    const initial = state(spaces, [...notes, sources])
    if (collapsed) {
      initial.workspaces[0]!.collapsedNodeIds = ['sources']
    }
    return arrange(initial, { spaceId: 'research' })
  }

  it('warns about an expanded window the grown Space now covers', async () => {
    const result = await sourcesBesideGrownSpace(false)
    expect(result.warnings).toContain('space_covers_node')
  })

  it('does not warn about a card the grown Space only covers at window size', async () => {
    const result = await sourcesBesideGrownSpace(true)
    expect(result.changed).toBe(true)
    expect(result.warnings).toEqual([])
    expect(result).not.toHaveProperty('overlaps')
  })
})

it('a dry run reports the revision of the snapshot it planned on', async () => {
  // Another write lands between the revision read and the state read.
  const older = crowdedRoot()
  const newer = state(
    [space('research', 'Research', { x: 0, y: 0, width: 400, height: 300 }, ['a'])],
    [note('a', 'Alpha', 24, 24), note('late', 'Late', 900, 900)],
  )
  let current = older
  let revision = 1
  let reads = 0
  const store: NodeControlAppStateStore = {
    readAppState: async () => {
      reads += 1
      if (reads === 1) {
        current = newer
        revision = 2
      }
      return current
    },
    readAppStateRevision: async () => revision,
    writeAppState: async () => {
      throw new Error('a dry run writes nothing')
    },
  }
  const result = await arrangeCanvasForNodeControl({
    store,
    input: { projectId: PROJECT_ID, dryRun: true },
  })
  expect(result.revision).toBe(2)
  expect(result.nodes.map(node => node.id)).toContain('late')
})
