import { describe, expect, it } from 'vitest'
import { mergePersistedAppStates } from '@shared/sync/mergePersistedAppStates'
import { DEFAULT_AGENT_SETTINGS } from '@contexts/settings/domain/agentSettings'
import { createTerminalDisplayReference } from '@contexts/settings/domain/terminalDisplayCalibration'
import type {
  PersistedAppState,
  WorkspaceSpaceRect,
} from '@contexts/workspace/presentation/renderer/types'

function createState(options: {
  rect: WorkspaceSpaceRect
  nodeTitle: string
  nodePosition?: { x: number; y: number }
}): PersistedAppState {
  const nodePosition = options.nodePosition ?? { x: 0, y: 0 }
  return {
    formatVersion: 1,
    activeWorkspaceId: 'w1',
    settings: DEFAULT_AGENT_SETTINGS,
    workspaces: [
      {
        id: 'w1',
        name: 'Workspace',
        path: '/tmp/workspace',
        worktreesRoot: '/tmp/workspace',
        viewport: { x: 0, y: 0, zoom: 1 },
        isMinimapVisible: true,
        spaces: [
          {
            id: 's1',
            name: 'Space',
            directoryPath: '/tmp/workspace',
            targetMountId: null,
            labelColor: null,
            nodeIds: ['n1'],
            rect: options.rect,
          },
        ],
        activeSpaceId: 's1',
        spaceArchiveRecords: [],
        nodes: [
          {
            id: 'n1',
            title: options.nodeTitle,
            position: nodePosition,
            width: 120,
            height: 90,
            kind: 'note',
            status: null,
            startedAt: null,
            endedAt: null,
            exitCode: null,
            lastError: null,
            scrollback: null,
            agent: null,
            task: { text: '' },
          },
        ],
      },
    ],
  }
}

describe('mergePersistedAppStates', () => {
    it('keeps the first saved terminal display baseline when two clients capture concurrently', () => {
    const ancestor = createState({
      rect: { x: 0, y: 0, width: 100, height: 100 },
      nodeTitle: 'old',
    })
    const first = structuredClone(ancestor)
    const second = structuredClone(ancestor)
    const firstBaseline = createTerminalDisplayReference({
      measurement: {
        fontSize: 14,
        fontFamily: 'monospace',
        lineHeight: 20,
        letterSpacing: 0,
        cols: 80,
        rows: 24,
        cssCellWidth: 8.4,
        cssCellHeight: 20,
        effectiveDpr: 1,
        windowDevicePixelRatio: 1,
        visualViewportScale: null,
        runtime: 'browser',
        measuredAt: '2026-12-04T04:47:59.996Z',
      },
      rendererKind: 'dom',
    })
    const secondBaseline = createTerminalDisplayReference({
      measurement: {
        fontSize: 14,
        fontFamily: 'monospace',
        lineHeight: 20,
        letterSpacing: 0,
        cols: 80,
        rows: 24,
        cssCellWidth: 8.4,
        cssCellHeight: 20,
        effectiveDpr: 1,
        windowDevicePixelRatio: 1,
        visualViewportScale: null,
        runtime: 'browser',
        measuredAt: '2026-12-04T04:48:00.196Z',
      },
      rendererKind: 'dom',
    })
    first.settings = { ...first.settings, terminalDisplayReference: firstBaseline }
    second.settings = { ...second.settings, terminalDisplayReference: secondBaseline }

    // #911 I3: both captured from "no baseline"; the first writer's value wins so the
    // loser stops re-asserting its own capture against a moving remote.
    expect(
      mergePersistedAppStates(first, second, ancestor).settings.terminalDisplayReference,
    ).toEqual(firstBaseline)
  })

  it('still prefers the local baseline when recalibrating an existing one', () => {
    const ancestor = createState({
      rect: { x: 0, y: 0, width: 100, height: 100 },
      nodeTitle: 'old',
    })
    const existingBaseline = createTerminalDisplayReference({
      measurement: {
        fontSize: 14,
        fontFamily: 'monospace',
        lineHeight: 20,
        letterSpacing: 0,
        cols: 80,
        rows: 24,
        cssCellWidth: 8.4,
        cssCellHeight: 20,
        effectiveDpr: 1,
        windowDevicePixelRatio: 1,
        visualViewportScale: null,
        runtime: 'browser',
        measuredAt: '2026-12-04T04:40:00.000Z',
      },
      rendererKind: 'dom',
    })
    ancestor.settings = { ...ancestor.settings, terminalDisplayReference: existingBaseline }
    const latest = structuredClone(ancestor)
    const local = structuredClone(ancestor)
    const latestBaseline = createTerminalDisplayReference({
      measurement: { ...existingBaseline.measurement, measuredAt: '2026-12-04T04:47:59.996Z' },
      rendererKind: 'dom',
    })
    const localBaseline = createTerminalDisplayReference({
      measurement: { ...existingBaseline.measurement, measuredAt: '2026-12-04T04:48:00.196Z' },
      rendererKind: 'dom',
    })
    latest.settings = { ...latest.settings, terminalDisplayReference: latestBaseline }
    local.settings = { ...local.settings, terminalDisplayReference: localBaseline }

    // A deliberate recalibration race keeps the existing local-wins rule; first-wins
    // applies only to the first capture, when the ancestor has no baseline.
    expect(
      mergePersistedAppStates(latest, local, ancestor).settings.terminalDisplayReference,
    ).toEqual(localBaseline)
  })

it('keeps base space rect when local did not change it (snapshot-aware)', () => {
    const snapshotRect: WorkspaceSpaceRect = { x: 0, y: 0, width: 100, height: 100 }
    const expandedRect: WorkspaceSpaceRect = { x: 0, y: 0, width: 180, height: 120 }

      const baseSnapshot = createState({ rect: snapshotRect, nodeTitle: 'snapshot' })
    const base = createState({
      rect: expandedRect,
      nodeTitle: 'base',
      nodePosition: { x: 50, y: 25 },
    })
    const local = createState({ rect: snapshotRect, nodeTitle: 'local-change' })

    const merged = mergePersistedAppStates(base, local, baseSnapshot)

    expect(merged.workspaces[0]?.spaces[0]?.rect).toEqual(expandedRect)
    expect(merged.workspaces[0]?.nodes[0]?.title).toBe('local-change')
    expect(merged.workspaces[0]?.nodes[0]?.position).toEqual({ x: 50, y: 25 })
  })

  it('keeps local space rect when base did not change it (snapshot-aware)', () => {
    const snapshotRect: WorkspaceSpaceRect = { x: 0, y: 0, width: 100, height: 100 }
    const localRect: WorkspaceSpaceRect = { x: 10, y: 20, width: 160, height: 140 }

    const baseSnapshot = createState({ rect: snapshotRect, nodeTitle: 'snapshot' })
    const base = createState({ rect: snapshotRect, nodeTitle: 'base' })
    const local = createState({ rect: localRect, nodeTitle: 'local-change' })

    const merged = mergePersistedAppStates(base, local, baseSnapshot)

    expect(merged.workspaces[0]?.spaces[0]?.rect).toEqual(localRect)
  })

  it('keeps a locally changed space pin when the base did not change it', () => {
    const rect: WorkspaceSpaceRect = { x: 0, y: 0, width: 100, height: 100 }
    const baseSnapshot = createState({ rect, nodeTitle: 'snapshot' })
    const base = createState({ rect, nodeTitle: 'base' })
    const local = createState({ rect, nodeTitle: 'local' })
    baseSnapshot.workspaces[0]!.spaces[0]!.pinned = false
    base.workspaces[0]!.spaces[0]!.pinned = false
    local.workspaces[0]!.spaces[0]!.pinned = true

    const merged = mergePersistedAppStates(base, local, baseSnapshot)

    expect(merged.workspaces[0]?.spaces[0]?.pinned).toBe(true)
  })

  it('keeps base child-space topology when local did not change it (snapshot-aware)', () => {
    const rect: WorkspaceSpaceRect = { x: 0, y: 0, width: 100, height: 100 }
    const snapshotBoundary = {
      allowedMountIds: ['mount-1'],
      scopesByMountId: {
        'mount-1': {
          rootPath: '/tmp/workspace',
          rootUri: 'file:///tmp/workspace',
        },
      },
      allowedPluginIds: null,
      capabilities: null,
      trustLevel: null,
    }
    const childBoundary = {
      ...snapshotBoundary,
      scopesByMountId: {
        'mount-1': {
          rootPath: '/tmp/workspace/packages/app',
          rootUri: 'file:///tmp/workspace/packages/app',
        },
      },
    }

    const baseSnapshot = createState({ rect, nodeTitle: 'snapshot' })
    const base = createState({ rect, nodeTitle: 'base' })
    const local = createState({ rect, nodeTitle: 'local' })

    baseSnapshot.workspaces[0]!.spaces[0] = {
      ...baseSnapshot.workspaces[0]!.spaces[0]!,
      parentSpaceId: null,
      boundary: snapshotBoundary,
      sortOrder: 0,
    }
    base.workspaces[0]!.spaces[0] = {
      ...base.workspaces[0]!.spaces[0]!,
      parentSpaceId: 'parent-space',
      boundary: childBoundary,
      sortOrder: 7,
    }
    local.workspaces[0]!.spaces[0] = {
      ...local.workspaces[0]!.spaces[0]!,
      parentSpaceId: null,
      boundary: snapshotBoundary,
      sortOrder: 0,
    }

    const merged = mergePersistedAppStates(base, local, baseSnapshot)
    const mergedSpace = merged.workspaces[0]?.spaces[0]

    expect(mergedSpace?.parentSpaceId).toBe('parent-space')
    expect(mergedSpace?.boundary).toEqual(childBoundary)
    expect(mergedSpace?.sortOrder).toBe(7)
  })

  it('keeps base task linkedAgentNodeId when local did not change it (snapshot-aware)', () => {
    const baseLinkedAgentNodeId = 'agent-1'

    const createTaskState = (options: { linkedAgentNodeId: string | null }) =>
      ({
        formatVersion: 1,
        activeWorkspaceId: 'w1',
        settings: DEFAULT_AGENT_SETTINGS,
        workspaces: [
          {
            id: 'w1',
            name: 'Workspace',
            path: '/tmp/workspace',
            worktreesRoot: '/tmp/workspace',
            viewport: { x: 0, y: 0, zoom: 1 },
            isMinimapVisible: true,
            spaces: [
              {
                id: 's1',
                name: 'Space',
                directoryPath: '/tmp/workspace',
                targetMountId: null,
                labelColor: null,
                nodeIds: ['task-1'],
                rect: { x: 0, y: 0, width: 1200, height: 800 },
              },
            ],
            activeSpaceId: 's1',
            spaceArchiveRecords: [],
            nodes: [
              {
                id: 'task-1',
                title: 'task',
                position: { x: 0, y: 0 },
                width: 320,
                height: 240,
                kind: 'task',
                status: null,
                startedAt: null,
                endedAt: null,
                exitCode: null,
                lastError: null,
                scrollback: null,
                agent: null,
                task: {
                  requirement: 'do the thing',
                  status: 'todo',
                  priority: 'medium',
                  tags: [],
                  linkedAgentNodeId: options.linkedAgentNodeId,
                  agentSessions: [],
                  lastRunAt: null,
                  autoGeneratedTitle: false,
                  createdAt: null,
                  updatedAt: null,
                },
              },
            ],
          },
        ],
      }) satisfies PersistedAppState

    const baseSnapshot = createTaskState({ linkedAgentNodeId: null })

    const base: PersistedAppState = {
      ...createTaskState({ linkedAgentNodeId: baseLinkedAgentNodeId }),
      workspaces: [
        {
          ...createTaskState({ linkedAgentNodeId: baseLinkedAgentNodeId }).workspaces[0],
          nodes: [
            ...createTaskState({ linkedAgentNodeId: baseLinkedAgentNodeId }).workspaces[0].nodes,
            {
              id: baseLinkedAgentNodeId,
              title: 'agent',
              position: { x: 420, y: 0 },
              width: 320,
              height: 240,
              kind: 'agent',
              status: 'running',
              startedAt: null,
              endedAt: null,
              exitCode: null,
              lastError: null,
              scrollback: null,
              agent: null,
              task: null,
            },
          ],
        },
      ],
    }

    const local = createTaskState({ linkedAgentNodeId: null })

    const merged = mergePersistedAppStates(base, local, baseSnapshot)
    const mergedTask = merged.workspaces[0]?.nodes.find(node => node.id === 'task-1')

    expect(mergedTask?.task).toBeTruthy()
    const mergedTaskData = mergedTask?.task as { linkedAgentNodeId?: unknown } | undefined | null
    expect(mergedTaskData?.linkedAgentNodeId).toBe(baseLinkedAgentNodeId)
  })

  it('removes a space when local deletes it (snapshot-aware)', () => {
    const snapshotRect: WorkspaceSpaceRect = { x: 0, y: 0, width: 100, height: 100 }

    const baseSnapshot = createState({ rect: snapshotRect, nodeTitle: 'snapshot' })
    const base = createState({ rect: snapshotRect, nodeTitle: 'base' })
    const local: PersistedAppState = {
      ...baseSnapshot,
      workspaces: [
        {
          ...baseSnapshot.workspaces[0],
          spaces: [],
          nodes: [],
          activeSpaceId: null,
        },
      ],
    }

    const merged = mergePersistedAppStates(base, local, baseSnapshot)

    expect(merged.workspaces[0]?.spaces).toHaveLength(0)
    expect(merged.workspaces[0]?.nodes).toHaveLength(0)
  })

  it('removes a space when base deletes it (snapshot-aware)', () => {
    const snapshotRect: WorkspaceSpaceRect = { x: 0, y: 0, width: 100, height: 100 }

    const baseSnapshot = createState({ rect: snapshotRect, nodeTitle: 'snapshot' })
    const base: PersistedAppState = {
      ...baseSnapshot,
      workspaces: [
        {
          ...baseSnapshot.workspaces[0],
          spaces: [],
          nodes: [],
          activeSpaceId: null,
        },
      ],
    }
    const local = createState({ rect: snapshotRect, nodeTitle: 'local' })

    const merged = mergePersistedAppStates(base, local, baseSnapshot)

    expect(merged.workspaces[0]?.spaces).toHaveLength(0)
    expect(merged.workspaces[0]?.nodes).toHaveLength(0)
  })
})

it('preserves external content and membership while the publisher changes only geometry', () => {
  const ancestor = createState({ rect: { x: 0, y: 0, width: 100, height: 100 }, nodeTitle: 'old' })
  const latest = structuredClone(ancestor)
  const local = structuredClone(ancestor)
  local.workspaces[0].nodes[0].position.x = 50
  latest.workspaces[0].name = 'External workspace'
  latest.workspaces[0].environmentVariables = { TEST: 'external' }
  latest.settings = { ...latest.settings, releaseNotesSeenVersion: 'external' }
  latest.workspaces[0].nodes[0].title = 'External title'
  latest.workspaces[0].nodes[0].task = { text: 'External text' }
  latest.workspaces[0].spaces.push({ ...latest.workspaces[0].spaces[0], id: 's2', nodeIds: ['n1'] })
  latest.workspaces[0].spaces[0].nodeIds = []
  const result = mergePersistedAppStates(latest, local, ancestor)
  expect(result.workspaces[0].nodes[0]).toMatchObject({
    title: 'External title',
    task: { text: 'External text' },
    position: { x: 50 },
  })
  expect(result.workspaces[0]).toMatchObject({
    name: 'External workspace',
    environmentVariables: { TEST: 'external' },
  })
  expect(result.settings.releaseNotesSeenVersion).toBe('external')
  expect(result.workspaces[0].spaces.map(s => s.nodeIds)).toEqual([[], ['n1']])
})

it.each([
  [
    'task',
    {
      requirement: 'external',
      status: 'done',
      priority: 'high',
      tags: ['external'],
      linkedAgentNodeId: null,
    },
  ],
  ['website', { url: 'https://example.com/external' }],
] as const)('preserves the complete %s payload', (kind, task) => {
  const ancestor = createState({ rect: { x: 0, y: 0, width: 100, height: 100 }, nodeTitle: 'old' })
  const latest = structuredClone(ancestor),
    local = structuredClone(ancestor)
  latest.workspaces[0].nodes[0] = {
    ...latest.workspaces[0].nodes[0],
    kind,
    task,
  } as (typeof latest.workspaces)[0]['nodes'][number]
  local.workspaces[0].nodes[0].width = 200
  expect(mergePersistedAppStates(latest, local, ancestor).workspaces[0].nodes[0]).toMatchObject({
    kind,
    task,
    width: 200,
  })
})

it('deletes ancestor workspaces missing on either side and keeps creations', () => {
  const ancestor = createState({ rect: { x: 0, y: 0, width: 100, height: 100 }, nodeTitle: 'old' })
  const empty = { ...ancestor, workspaces: [] }
  expect(mergePersistedAppStates(ancestor, empty, ancestor).workspaces).toEqual([])
  expect(mergePersistedAppStates(empty, ancestor, ancestor).workspaces).toEqual([])
  expect(mergePersistedAppStates(empty, ancestor, empty).workspaces).toEqual(ancestor.workspaces)
  expect(mergePersistedAppStates(ancestor, empty, empty).workspaces).toEqual(ancestor.workspaces)
})

it('retains node creation/deletion and no-ancestor local-wins compatibility', () => {
  const ancestor = createState({ rect: { x: 0, y: 0, width: 100, height: 100 }, nodeTitle: 'old' })
  const empty = structuredClone(ancestor)
  empty.workspaces[0].nodes = []
  for (const [latest, local] of [
    [ancestor, empty],
    [empty, ancestor],
  ]) {
    expect(mergePersistedAppStates(latest, local, ancestor).workspaces[0].nodes).toEqual([])
    expect(mergePersistedAppStates(latest, local, empty).workspaces[0].nodes).toHaveLength(1)
  }
  const local = structuredClone(ancestor)
  local.workspaces[0].nodes[0].title = 'local'
  expect(mergePersistedAppStates(ancestor, local).workspaces[0].nodes[0].title).toBe('local')
  expect(mergePersistedAppStates(ancestor, local, ancestor).workspaces[0].nodes[0].title).toBe(
    'local',
  )
})

it('canonicalizes trimmed task links and absent worker bindings before comparing', () => {
  const ancestor = createState({ rect: { x: 0, y: 0, width: 100, height: 100 }, nodeTitle: 'old' })
  ancestor.workspaces[0].nodes[0].kind = 'task'
  ancestor.workspaces[0].nodes[0].task = {
    requirement: 'task',
    status: 'todo',
    priority: 'medium',
    tags: [],
    agentSessions: [],
    linkedAgentNodeId: ' a ',
    lastRunAt: null,
    autoGeneratedTitle: false,
  }
  const latest = structuredClone(ancestor),
    local = structuredClone(ancestor)
  latest.workspaces[0].nodes[0].task = {
    ...ancestor.workspaces[0].nodes[0].task,
    linkedAgentNodeId: 'b',
  }
  latest.workspaces[0].nodes[0].workerBinding = { endpointId: 'remote', mountId: 'mount' }
  local.workspaces[0].nodes[0].task = {
    ...ancestor.workspaces[0].nodes[0].task,
    linkedAgentNodeId: 'a',
  }
  local.workspaces[0].nodes[0].workerBinding = null
  expect(mergePersistedAppStates(latest, local, ancestor).workspaces[0].nodes[0]).toMatchObject({
    task: { linkedAgentNodeId: 'b' },
    workerBinding: { endpointId: 'remote', mountId: 'mount' },
  })
})
