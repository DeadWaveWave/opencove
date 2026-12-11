import { expect, it } from 'vitest'
import { buildWorkerSpaceArchiveRecord } from '../../../src/contexts/workspace/application/nodeControl/spaceArchiveRecord'
import {
  applySpaceArchive,
  resolveWorkerSpaceArchiveScope,
} from '../../../src/contexts/workspace/application/nodeControl/spaceArchivePlan'
import type { NodeControlWorkspace } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import type {
  PersistedWorkspaceState,
  WorkspaceSpaceState,
} from '../../../src/contexts/workspace/presentation/renderer/types'
import { toRuntimeNodes } from '../../../src/contexts/workspace/presentation/renderer/utils/nodeTransform'
import { buildSpaceArchiveRecord } from '../../../src/contexts/workspace/presentation/renderer/utils/spaceArchiveRecords'
import { normalizePersistedAppState } from '../../../src/platform/persistence/sqlite/normalize'

const now = new Date('2026-12-01T10:00:00.000Z')
const git = { worktreePath: '/trees/review', branch: 'review', head: 'abc123', pullRequest: null }

function workspace(): NodeControlWorkspace {
  const frame = (x: number) => ({ position: { x, y: 40 }, width: 300, height: 200 })
  return normalizePersistedAppState({
    formatVersion: 1,
    settings: {},
    activeWorkspaceId: 'p',
    workspaces: [
      {
        id: 'p',
        name: 'Project',
        path: '/repo',
        activeSpaceId: 'child',
        collapsedNodeIds: ['note', 'outside'],
        spaceArchiveRecords: Array.from({ length: 50 }, (_, index) => ({
          id: `old-${index}`,
          archivedAt: now.toISOString(),
          space: { id: `gone-${index}`, name: 'Old' },
          nodes: [],
        })),
        nodes: [
          {
            id: 'shell',
            kind: 'terminal',
            title: 'Shell',
            sessionId: 'pty-shell',
            runtimeKind: 'posix',
            executionDirectory: ' /trees/review ',
            labelColorOverride: 'red',
            startedAt: '2026-12-01T09:00:00.000Z',
            ...frame(0),
          },
          {
            id: 'agent',
            kind: 'agent',
            title: 'Reviewer',
            sessionId: 'pty-agent',
            status: 'running',
            agent: {
              provider: 'codex',
              prompt: 'Review the change',
              model: 'gpt-5',
              resumeSessionId: 'resume-1',
              resumeSessionIdVerified: true,
              executionDirectory: '/trees/review',
              expectedDirectory: '/trees/review',
              taskId: 'outside',
            },
            ...frame(400),
          },
          { id: 'note', kind: 'note', title: 'Brief', task: { text: 'Scope' }, ...frame(800) },
          {
            id: 'plugin',
            kind: 'plugin',
            title: 'Board',
            task: { pluginId: 'board', schemaVersion: 2, repoPath: '/repo', mountId: null },
            ...frame(1200),
          },
          {
            id: 'site',
            kind: 'website',
            title: 'Docs',
            task: { url: 'https://example.com' },
            ...frame(1600),
          },
          {
            id: 'outside',
            kind: 'task',
            title: 'Review task',
            task: {
              requirement: 'Review the change',
              status: 'doing',
              linkedAgentNodeId: 'agent',
              agentSessions: [],
            },
            ...frame(5000),
          },
        ],
        spaces: [
          {
            id: 'other',
            name: 'Other',
            nodeIds: ['outside'],
            rect: { x: 4000, y: 0, width: 2000, height: 600 },
          },
          {
            id: 'review',
            name: 'Review',
            directoryPath: '/trees/review',
            labelColor: 'green',
            nodeIds: ['shell', 'agent'],
            rect: { x: -40, y: 0, width: 2000, height: 600 },
          },
          {
            id: 'child',
            name: 'Notes',
            parentSpaceId: 'review',
            nodeIds: ['note', 'plugin', 'site'],
            rect: { x: 760, y: 20, width: 1200, height: 400 },
          },
        ],
      },
    ],
  })!.workspaces[0] as NodeControlWorkspace
}

it('scopes the target subtree with the shared planner, target first, and finds its worktree', () => {
  const scope = resolveWorkerSpaceArchiveScope(workspace(), 'review', [
    { path: '/repo', head: 'a', branch: 'main' },
    { path: '/trees/review', head: 'abc123', branch: 'review' },
  ])
  expect(scope.spaces.map(space => space.id)).toEqual(['review', 'child'])
  expect(scope.nodes.map(node => node.id)).toEqual(['shell', 'agent', 'note', 'plugin', 'site'])
  expect(scope.worktrees.map(binding => [binding.space.id, binding.worktree.branch])).toEqual([
    ['review', 'review'],
  ])
  expect(() => resolveWorkerSpaceArchiveScope(workspace(), 'missing', [])).toThrow(
    expect.objectContaining({ code: 'space.not_found' }),
  )
})

it('writes the same archive record the GUI builds from the same document', () => {
  const state = workspace()
  const scope = resolveWorkerSpaceArchiveScope(state, 'review', [])
  const worker = buildWorkerSpaceArchiveRecord({
    spaces: scope.spaces,
    nodes: state.nodes,
    git,
    archivedAt: now.toISOString(),
    recordId: 'record-1',
  })
  const gui = buildSpaceArchiveRecord({
    space: scope.target as unknown as WorkspaceSpaceState,
    spaces: scope.spaces as unknown as WorkspaceSpaceState[],
    nodes: toRuntimeNodes(state as unknown as PersistedWorkspaceState),
    git,
    archivedAt: now.toISOString(),
    recordId: 'record-1',
  })
  expect(worker).toEqual(gui)
  expect(worker.nodes.map(node => node.kind)).toEqual(['terminal', 'agent', 'note', 'plugin'])
  expect(worker.spaces?.map(space => space.id)).toEqual(['review', 'child'])
})

it('removes the scoped spaces and nodes, cleans relations and prepends one record', () => {
  const state = workspace()
  const scope = resolveWorkerSpaceArchiveScope(state, 'review', [])
  const record = buildWorkerSpaceArchiveRecord({
    spaces: scope.spaces,
    nodes: state.nodes,
    git: null,
    archivedAt: now.toISOString(),
    recordId: 'record-1',
  })
  const next = applySpaceArchive(state, scope, record, now)
  expect(next.spaces.map(space => space.id)).toEqual(['other'])
  expect(next.nodes.map(node => node.id)).toEqual(['outside'])
  expect(next.collapsedNodeIds).toEqual(['outside'])
  expect(next.activeSpaceId).toBeNull()
  expect(next.spaceArchiveRecords).toHaveLength(50)
  expect(next.spaceArchiveRecords[0]).toBe(record)
  expect(next.nodes[0].task).toMatchObject({
    linkedAgentNodeId: null,
    status: 'todo',
    agentSessions: [expect.objectContaining({ prompt: 'Review the change' })],
  })
  expect(state.spaces).toHaveLength(3)
})
