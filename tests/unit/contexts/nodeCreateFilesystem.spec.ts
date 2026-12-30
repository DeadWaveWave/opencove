// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import type { FileSystemStat } from '../../../src/shared/contracts/dto'
import { createAppError } from '../../../src/shared/errors/appError'
import { createNodeForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlUseCases'
import { getNodeForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlUseCases'
import { updateNodeForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlUpdate'
import { toCompactNodeData } from '../../../src/contexts/workspace/application/nodeControl/nodeDtos'
import type { NodeControlAppStateStore } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import type { SpaceLocatorResolverDeps } from '../../../src/contexts/workspace/application/nodeControl/spaceLocator'
import { resolveCanonicalNodeSize } from '../../../src/contexts/workspace/domain/workspaceNodeSizing'
import { normalizeAgentSettings } from '../../../src/contexts/settings/domain/agentSettings'
import { isPersistedNode } from '../../../src/shared/sync/persistedNodeValidation'
import { toPersistedState } from '../../../src/contexts/workspace/presentation/renderer/utils/persistence/toPersistedState'
import { buildFilesystemCanvasNode } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useNodesStore.filesystemNode'
import type { WorkspaceState } from '../../../src/contexts/workspace/presentation/renderer/types'
import { useCanvasCollapseStore } from '../../../src/contexts/workspace/presentation/renderer/store/useCanvasCollapseStore'
import { setCollapsed } from '../../../src/contexts/workspace/presentation/renderer/utils/canvasCollapse'
import { createMinimalState } from '../../contract/controlSurface/controlSurfaceHttpServer.sessionStreaming.testUtils'

type Stat = (input: { uri: string; mountId: string | null }) => Promise<FileSystemStat>

function fixture(stat: Stat) {
  let state = createMinimalState('/repo', 'project', 'space')
  let revision = 1
  const store: NodeControlAppStateStore = {
    readAppState: async () => state,
    readAppStateRevision: async () => revision,
    writeAppState: vi.fn(async next => {
      state = next as typeof state
      return { ok: true, level: 'full', bytes: 1, revision: ++revision }
    }),
  }
  const locatorDeps: SpaceLocatorResolverDeps = {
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
  }
  const runtime = {
    launchAgent: vi.fn(),
    spawnTerminal: vi.fn(),
    killSession: vi.fn(),
    statFilesystemEntry: vi.fn(stat),
  }
  return {
    store,
    locatorDeps,
    runtime,
    state: () => state,
    node: () => state.workspaces[0].nodes[0] as Record<string, unknown>,
  }
}

const entry =
  (kind: FileSystemStat['kind']): Stat =>
  async ({ uri }) => ({ uri, kind, sizeBytes: 1, mtimeMs: 1 })

const space = { kind: 'spaceId' as const, spaceId: 'space' }

/**
 * The persisted node the app writes when a person opens the same entry from the explorer, and
 * whether the window starts collapsed (createFolderNode collapses every new folder window; an
 * explorer-opened document starts expanded).
 */
function appPersisted(
  kind: 'document' | 'folder',
  uri: string,
  position: { x: number; y: number },
) {
  const size = resolveCanonicalNodeSize({
    kind,
    bucket: normalizeAgentSettings({}).standardWindowSizeBucket,
  })
  const node = buildFilesystemCanvasNode({
    id: 'app-node',
    payload:
      kind === 'document'
        ? { kind, document: { uri } }
        : {
            kind,
            folder: { uri, rootUri: 'file:///repo', viewMode: 'icons', expandedDirectoryUris: [] },
          },
    position,
    size,
    workerBinding: { endpointId: 'local', mountId: null },
    fallbackTitle: 'Document',
  })
  const workspace = {
    id: 'project',
    name: 'Project',
    path: '/repo',
    worktreesRoot: '',
    nodes: [node!],
    viewport: { x: 0, y: 0, zoom: 1 },
    isMinimapVisible: true,
    spaces: [],
    activeSpaceId: null,
    spaceArchiveRecords: [],
  } as unknown as WorkspaceState
  useCanvasCollapseStore.setState({ workspaces: {} })
  if (kind === 'folder') {
    useCanvasCollapseStore.getState().update('project', current => ({
      ...current,
      collapsedNodeIds: setCollapsed(current.collapsedNodeIds, node!.id, true),
    }))
  }
  const persisted = toPersistedState([workspace], 'project').workspaces[0]
  useCanvasCollapseStore.setState({ workspaces: {} })
  return {
    node: persisted.nodes[0] as unknown as Record<string, unknown>,
    collapsed: persisted.collapsedNodeIds?.includes(node!.id) ?? false,
  }
}

const PERSISTED_FIELDS = [
  'title',
  'titlePinnedByUser',
  'titleIsLiteral',
  'width',
  'height',
  'kind',
  'profileId',
  'runtimeKind',
  'workerBinding',
  'labelColorOverride',
  'status',
  'startedAt',
  'endedAt',
  'exitCode',
  'lastError',
  'scrollback',
  'executionDirectory',
  'expectedDirectory',
  'terminalProviderHint',
  'agent',
  'task',
] as const

const project = (node: Record<string, unknown>) =>
  Object.fromEntries(PERSISTED_FIELDS.map(key => [key, node[key] ?? null]))

describe('node.create document and folder', () => {
  it.each([
    ['document', '/repo/docs/README.md', 'file'],
    ['folder', '/repo/src', 'directory'],
  ] as const)('writes the %s node the app writes for the same entry', async (kind, path, type) => {
    const f = fixture(entry(type))
    const created = await createNodeForNodeControl({
      ...f,
      now: new Date('2026-12-11T00:00:00Z'),
      input: { kind, space, data: { path } },
    })
    const worker = f.node()
    expect(isPersistedNode(worker)).toBe(true)
    const { node: app, collapsed } = appPersisted(
      kind,
      `file://${path}`,
      worker.position as { x: number; y: number },
    )
    expect(isPersistedNode(app)).toBe(true)
    expect(project(worker)).toEqual(project(app))
    expect(f.state().workspaces[0].collapsedNodeIds?.includes(created.node.id) ?? false).toBe(
      collapsed,
    )
    expect(collapsed).toBe(kind === 'folder')
    expect(worker.task).toEqual(
      kind === 'document'
        ? { uri: `file://${path}` }
        : {
            uri: `file://${path}`,
            rootUri: 'file:///repo',
            viewMode: 'icons',
            expandedDirectoryUris: [],
          },
    )
    expect(f.runtime.statFilesystemEntry).toHaveBeenCalledWith({
      uri: `file://${path}`,
      mountId: null,
    })
    expect(created.node).toMatchObject({
      kind,
      title: path.split('/').at(-1),
      spaceId: 'space',
      data: { kind, path, uri: `file://${path}` },
    })
    const read = await getNodeForNodeControl({ store: f.store, input: { nodeId: created.node.id } })
    expect(read.node.data).toEqual(created.node.data)
    expect(toCompactNodeData(worker)).toEqual({ kind, path })
  })

  // #995: the mount answers with its own spelling, which the canvas compares when it opens a file.
  it.each([
    ['document', 'file', { uri: 'file:///repo/src' }],
    ['folder', 'directory', { uri: 'file:///repo/src', rootUri: 'file:///repo' }],
  ] as const)('stores a %s the way the mount spells it', async (kind, type, task) => {
    const f = fixture(async () => ({
      uri: 'file:///repo/src',
      kind: type,
      sizeBytes: 1,
      mtimeMs: 1,
    }))
    const created = await createNodeForNodeControl({
      ...f,
      now: new Date(),
      input: { kind, space, data: { path: '/data/repo/src' } },
    })
    expect(f.node().task).toMatchObject(task)
    expect(created.node).toMatchObject({ title: 'src', data: { path: '/repo/src', uri: task.uri } })
  })

  it('keeps a caller title and lets update rename and move the window', async () => {
    const f = fixture(entry('file'))
    const created = await createNodeForNodeControl({
      ...f,
      now: new Date(),
      input: { kind: 'document', space, title: 'Guide', data: { path: '/repo/README.md' } },
    })
    expect(created.node.title).toBe('Guide')
    const updated = await updateNodeForNodeControl({
      store: f.store,
      input: { kind: 'document', nodeId: created.node.id, title: 'Readme', frame: { x: 40 } },
    })
    expect(updated.node).toMatchObject({ title: 'Readme', frame: { x: 40 } })
    expect(f.node().task).toEqual({ uri: 'file:///repo/README.md' })
  })

  // The app renames a folder window to its folder's name whenever it loads; a person cannot rename it.
  it('refuses a title for a folder window, on create and on update', async () => {
    const message =
      "A folder window always shows its folder's name, as in the app, so it takes no title. Nothing was changed."
    const f = fixture(entry('directory'))
    await expect(
      createNodeForNodeControl({
        ...f,
        now: new Date(),
        input: { kind: 'folder', space, title: 'Sources', data: { path: '/repo/src' } },
      }),
    ).rejects.toMatchObject({
      code: 'common.invalid_input',
      debugMessage: message,
      details: { reason: 'folder_title' },
    })
    expect(f.runtime.statFilesystemEntry).not.toHaveBeenCalled()
    const created = await createNodeForNodeControl({
      ...f,
      now: new Date(),
      input: { kind: 'folder', space, data: { path: '/repo/src' } },
    })
    const before = structuredClone(f.state())
    await expect(
      updateNodeForNodeControl({
        store: f.store,
        input: { kind: 'folder', nodeId: created.node.id, title: 'Sources' },
      }),
    ).rejects.toMatchObject({ code: 'common.invalid_input', debugMessage: message })
    expect(f.state()).toEqual(before)
    // Geometry still updates.
    await expect(
      updateNodeForNodeControl({
        store: f.store,
        input: { kind: 'folder', nodeId: created.node.id, frame: { x: 40 } },
      }),
    ).resolves.toMatchObject({ changed: true })
  })

  it('places a window at an explicit frame through the shared placement and guard', async () => {
    const f = fixture(entry('file'))
    const created = await createNodeForNodeControl({
      ...f,
      now: new Date(),
      input: {
        kind: 'document',
        space,
        frame: { x: 40, y: 60, width: 520 },
        data: { path: '/repo/README.md' },
      },
    })
    expect(created.node.frame).toMatchObject({ x: 40, y: 60, width: 520 })
  })

  it('refuses a relative path before reading the filesystem', async () => {
    const f = fixture(entry('file'))
    await expect(
      createNodeForNodeControl({
        ...f,
        now: new Date(),
        input: { kind: 'document', space, data: { path: 'README.md' } },
      }),
    ).rejects.toMatchObject({ code: 'common.invalid_input' })
    expect(f.runtime.statFilesystemEntry).not.toHaveBeenCalled()
  })

  it.each([
    ['document', 'directory', 'opencove node create folder /repo/src'],
    ['folder', 'file', 'opencove node create document /repo/src'],
  ] as const)('refuses a %s for a %s and names the other kind', async (kind, type, next) => {
    const f = fixture(entry(type))
    await expect(
      createNodeForNodeControl({
        ...f,
        now: new Date(),
        input: { kind, space, data: { path: '/repo/src' } },
      }),
    ).rejects.toMatchObject({
      code: 'common.invalid_input',
      details: { reason: 'filesystem_entry_kind', next: [next] },
    })
    expect(f.state().workspaces[0].nodes).toHaveLength(0)
  })

  it('refuses a missing path with a listing of its folder', async () => {
    const f = fixture(async () => {
      throw createAppError('filesystem.stat_failed', { params: { reason: 'not_found' } })
    })
    await expect(
      createNodeForNodeControl({
        ...f,
        now: new Date(),
        input: { kind: 'document', space, data: { path: '/repo/missing.md' } },
      }),
    ).rejects.toMatchObject({
      code: 'common.invalid_input',
      details: { reason: 'path_not_found', next: ['opencove fs ls --uri file:///repo'] },
    })
    expect(f.state().workspaces[0].nodes).toHaveLength(0)
  })

  it('refuses a path outside the approved roots, as the filesystem commands do', async () => {
    const f = fixture(async () => {
      throw createAppError('common.approved_path_required')
    })
    await expect(
      createNodeForNodeControl({
        ...f,
        now: new Date(),
        input: { kind: 'document', space, data: { path: '/etc/hosts' } },
      }),
    ).rejects.toMatchObject({
      code: 'common.approved_path_required',
      details: {
        reason: 'outside_approved_roots',
        next: ['opencove mount list --project project --fields rootUri'],
      },
    })
    expect(f.state().workspaces[0].nodes).toHaveLength(0)
  })

  it('lets a folder outside the Space browse only itself', async () => {
    const f = fixture(entry('directory'))
    await createNodeForNodeControl({
      ...f,
      now: new Date(),
      input: { kind: 'folder', space, data: { path: '/shared/assets' } },
    })
    expect(f.node().task).toMatchObject({
      uri: 'file:///shared/assets',
      rootUri: 'file:///shared/assets',
    })
  })
})
