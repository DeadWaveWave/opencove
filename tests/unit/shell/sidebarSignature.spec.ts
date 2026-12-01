import type { Node } from '@xyflow/react'
import { describe, expect, it } from 'vitest'
import {
  agentAttentionKey,
  sidebarSignature,
} from '../../../src/app/renderer/shell/utils/sidebarAgents'
import type {
  TerminalNodeData,
  WorkspaceSpaceState,
  WorkspaceState,
} from '../../../src/contexts/workspace/presentation/renderer/types'

// What the sidebar tree reads of the documents is its signature: while it is unchanged the sidebar
// keeps rendering the workspaces it has. A field the tree reads that the signature leaves out is a
// sidebar that stops updating for it, so each field has its row; and what the sidebar does not
// show has a row that leaves the signature as it is.

function agent(overrides: Partial<TerminalNodeData> = {}): Node<TerminalNodeData> {
  return {
    id: 'ag',
    position: { x: 0, y: 0 },
    width: 320,
    height: 240,
    data: {
      sessionId: 'ag-session',
      title: 'Agent title',
      titlePinnedByUser: true,
      width: 320,
      height: 240,
      kind: 'agent',
      status: 'standby',
      startedAt: '2026-03-29T10:00:00.000Z',
      endedAt: null,
      exitCode: null,
      lastError: null,
      scrollback: null,
      executionDirectory: '/tmp/a',
      expectedDirectory: '/tmp/a',
      agent: { provider: 'codex', taskId: null },
      task: null,
      note: null,
      ...overrides,
    } as unknown as TerminalNodeData,
  }
}
function terminal(): Node<TerminalNodeData> {
  return {
    ...agent(),
    id: 'plain',
    data: { ...agent().data, kind: 'terminal', agent: null, title: 'plain' },
  }
}
function space(id: string, overrides: Partial<WorkspaceSpaceState> = {}): WorkspaceSpaceState {
  return {
    id,
    name: id,
    directoryPath: '/tmp/a',
    targetMountId: null,
    labelColor: null,
    nodeIds: [],
    rect: { x: 0, y: 0, width: 800, height: 600 },
    ...overrides,
  } as WorkspaceSpaceState
}
const base: WorkspaceState = {
  id: 'a',
  name: 'Alpha',
  iconId: null,
  path: '/tmp/a',
  worktreesRoot: '',
  nodes: [agent(), terminal()],
  viewport: { x: 0, y: 0, zoom: 1 },
  isMinimapVisible: true,
  spaces: [space('s1', { nodeIds: ['ag', 'plain'] }), space('s2')],
  activeSpaceId: null,
  spaceArchiveRecords: [],
} as unknown as WorkspaceState

const waiting = (since: number) => new Map([[agentAttentionKey('a', 'ag'), since]])
const withAgent = (overrides: Partial<TerminalNodeData>) => (workspace: WorkspaceState) => ({
  ...workspace,
  nodes: workspace.nodes.map(node => (node.id === 'ag' ? agent(overrides) : node)),
})
const withSpace =
  (id: string, overrides: Partial<WorkspaceSpaceState>) => (workspace: WorkspaceState) => ({
    ...workspace,
    spaces: workspace.spaces.map(item => (item.id === id ? { ...item, ...overrides } : item)),
  })

type Row = {
  field: string
  before?: (workspace: WorkspaceState) => WorkspaceState
  change: (workspace: WorkspaceState) => WorkspaceState
  needsYou?: [ReadonlyMap<string, number>, ReadonlyMap<string, number>]
}
const none = new Map<string, number>()

const READS: Row[] = [
  { field: 'project name', change: workspace => ({ ...workspace, name: 'Renamed' }) },
  { field: 'project icon', change: workspace => ({ ...workspace, iconId: 'folder' as never }) },
  { field: 'project path', change: workspace => ({ ...workspace, path: '/tmp/elsewhere' }) },
  { field: 'active Space', change: workspace => ({ ...workspace, activeSpaceId: 's2' }) },
  { field: 'Space name', change: withSpace('s2', { name: 'Renamed' }) },
  { field: 'Space label colour', change: withSpace('s2', { labelColor: 'blue' }) },
  { field: 'Space pinned', change: withSpace('s2', { pinned: true }) },
  { field: 'Space parent', change: withSpace('s2', { parentSpaceId: 's1' }) },
  { field: 'Space directory', change: withSpace('s2', { directoryPath: '/tmp/a/wt' }) },
  { field: 'Space mount', change: withSpace('s2', { targetMountId: 'mount' }) },
  {
    field: 'Space order',
    change: workspace => ({ ...workspace, spaces: [...workspace.spaces].reverse() }),
  },
  {
    field: 'agent id',
    before: workspace => ({ ...workspace, spaces: [] }),
    change: workspace => ({
      ...workspace,
      nodes: workspace.nodes.map(node => (node.id === 'ag' ? { ...node, id: 'ag2' } : node)),
    }),
  },
  { field: 'agent title', change: withAgent({ title: 'Another title' }) },
  { field: 'agent label colour', change: withAgent({ labelColorOverride: 'blue' }) },
  {
    field: 'the Space an agent sits in',
    change: workspace => ({
      ...workspace,
      spaces: workspace.spaces.map(item =>
        item.id === 's1'
          ? { ...item, nodeIds: ['plain'] }
          : item.id === 's2'
            ? { ...item, nodeIds: ['ag'] }
            : item,
      ),
    }),
  },
  { field: 'agent status', change: withAgent({ status: 'running' }) },
  {
    field: 'agent blocked reason',
    change: withAgent({
      agentRuntimeObservation: {
        status: 'standby',
        blockedReason: 'permission',
        source: 'hook',
        hookInstallState: null,
        degraded: false,
      },
    } as never),
  },
  { field: 'agent started at', change: withAgent({ startedAt: '2026-03-30T10:00:00.000Z' }) },
  {
    field: 'since when an agent waits for you',
    change: workspace => workspace,
    needsYou: [waiting(100), waiting(200)],
  },
  {
    field: 'an agent starts to wait for you',
    change: workspace => workspace,
    needsYou: [none, waiting(100)],
  },
  {
    field: 'agent provider',
    change: withAgent({ agent: { provider: 'claude-code', taskId: null } } as never),
  },
  {
    field: 'provider of a terminal presented as an agent',
    before: workspace => ({
      ...workspace,
      nodes: workspace.nodes.map(node =>
        node.id === 'plain'
          ? {
              ...node,
              data: {
                ...node.data,
                agentOverlay: {
                  provider: 'codex',
                  status: 'running',
                  activity: { phase: 'running' },
                },
              },
            }
          : node,
      ),
    }),
    change: workspace =>
      ({
        ...workspace,
        nodes: workspace.nodes.map(node =>
          node.id === 'plain'
            ? {
                ...node,
                data: {
                  ...node.data,
                  agentOverlay: {
                    ...(node.data.agentOverlay as object),
                    provider: 'claude-code',
                  },
                },
              }
            : node,
        ),
      }) as WorkspaceState,
  },
]

const IGNORED: Row[] = [
  {
    field: 'a Space frame',
    change: withSpace('s1', { rect: { x: 50, y: 50, width: 900, height: 700 } }),
  },
  {
    field: 'a window position',
    change: workspace => ({
      ...workspace,
      nodes: workspace.nodes.map(node => ({ ...node, position: { x: 90, y: 90 } })),
    }),
  },
  {
    field: 'an agent window size',
    change: workspace => ({
      ...workspace,
      nodes: workspace.nodes.map(node => ({
        ...node,
        width: 500,
        data: { ...node.data, width: 500 },
      })),
    }),
  },
  {
    field: 'a plain window title',
    change: workspace => ({
      ...workspace,
      nodes: workspace.nodes.map(node =>
        node.id === 'plain' ? { ...node, data: { ...node.data, title: 'renamed' } } : node,
      ),
    }),
  },
  {
    field: 'terminal output',
    change: workspace => ({
      ...workspace,
      nodes: workspace.nodes.map(node => ({ ...node, data: { ...node.data, scrollback: 'text' } })),
    }),
  },
  {
    field: 'a plain window joining a Space',
    change: withSpace('s2', { nodeIds: ['plain-2'] }),
  },
  {
    field: 'the viewport',
    change: workspace => ({ ...workspace, viewport: { x: 5, y: 5, zoom: 2 } }),
  },
  { field: 'the minimap switch', change: workspace => ({ ...workspace, isMinimapVisible: false }) },
  { field: 'the worktrees root', change: workspace => ({ ...workspace, worktreesRoot: '/wt' }) },
]

function signatures(row: Row): [string, string] {
  const before = row.before ? row.before(base) : base
  const [needsBefore, needsAfter] = row.needsYou ?? [none, none]
  return [
    sidebarSignature([before], needsBefore),
    sidebarSignature([row.change(before)], needsAfter),
  ]
}

describe('sidebarSignature', () => {
  it.each(READS.map(row => [row.field, row] as const))('changes with %s', (_field, row) => {
    const [before, after] = signatures(row)
    expect(after).not.toBe(before)
  })

  it.each(IGNORED.map(row => [row.field, row] as const))(
    'does not change with %s',
    (_field, row) => {
      const [before, after] = signatures(row)
      expect(after).toBe(before)
    },
  )

  it('changes when any one of the projects changes', () => {
    const other = { ...base, id: 'b', name: 'Beta' }
    const first = sidebarSignature([base, other], none)
    const second = sidebarSignature([base, { ...other, name: 'Beta 2' }], none)
    expect(second).not.toBe(first)
    expect(sidebarSignature([base], none)).toBe(sidebarSignature([base], none))
  })

  it('tells the projects apart in order', () => {
    const other = { ...base, id: 'b', name: 'Beta' }
    expect(sidebarSignature([base, other], none)).not.toBe(sidebarSignature([other, base], none))
  })
})
