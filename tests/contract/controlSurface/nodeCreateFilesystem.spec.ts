// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerNodeControlHandlers } from '../../../src/app/main/controlSurface/handlers/nodeControlHandlers'
import { registerFilesystemHandlers } from '../../../src/app/main/controlSurface/handlers/filesystemHandlers'
import { createWorkerTopologyStore } from '../../../src/app/main/controlSurface/topology/topologyStore'
import type { ApprovedWorkspaceStore } from '../../../src/contexts/workspace/infrastructure/approval/ApprovedWorkspaceStore'
import type { CreateNodeResult, GetNodeResult } from '../../../src/shared/contracts/dto/nodeControl'
import { toFileUri } from '../../../src/contexts/filesystem/domain/fileUri'
import {
  createInMemoryPersistenceStore,
  createMinimalState,
} from './controlSurfaceHttpServer.sessionStreaming.testUtils'

let root = ''
let outside = ''
let surface: ReturnType<typeof createControlSurface>

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'opencove-docnode-'))
  outside = await mkdtemp(join(tmpdir(), 'opencove-docnode-outside-'))
  await writeFile(join(root, 'README.md'), '# Readme\n')
  await mkdir(join(root, 'src'))
  await writeFile(join(outside, 'secret.md'), 'secret\n')
  const store = createInMemoryPersistenceStore()
  await store.writeAppState(createMinimalState(root, 'project', 'space'))
  const topology = createWorkerTopologyStore({ userDataPath: root })
  surface = createControlSurface()
  const approvedWorkspaces = {
    isPathApproved: async (path: string) => path === root || path.startsWith(`${root}/`),
  } as unknown as ApprovedWorkspaceStore
  registerFilesystemHandlers(surface, { approvedWorkspaces })
  registerNodeControlHandlers(surface, { topology, getPersistenceStore: async () => store })
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
  await rm(outside, { recursive: true, force: true })
})

const invoke = (kind: 'query' | 'command', id: string, payload: unknown) =>
  surface.invoke({ now: () => new Date() }, { kind, id, payload })

const create = (kind: string, path: string) =>
  invoke('command', 'node.create', {
    kind,
    space: { kind: 'spaceId', spaceId: 'space' },
    data: { path },
  })

it('creates a document window for an approved file and reads it back with its path', async () => {
  const path = join(root, 'README.md')
  const created = await create('document', path)
  expect(created.ok).toBe(true)
  const node = (created as { value: CreateNodeResult }).value.node
  expect(node).toMatchObject({
    kind: 'document',
    title: 'README.md',
    spaceId: 'space',
    data: { kind: 'document', path, uri: toFileUri(path) },
  })
  const read = await invoke('query', 'node.get', { nodeId: node.id })
  expect((read as { value: GetNodeResult }).value.node.data).toEqual(node.data)
  const listed = await invoke('query', 'node.list', { projectId: 'project', kind: 'document' })
  expect(listed).toMatchObject({ ok: true, value: { nodes: [{ id: node.id, data: { path } }] } })
  const renamed = await invoke('command', 'node.update', {
    kind: 'document',
    nodeId: node.id,
    title: 'Guide',
  })
  expect(renamed).toMatchObject({ ok: true, value: { node: { title: 'Guide' } } })
})

it('creates a folder window that may browse up to the Space folder', async () => {
  const created = await create('folder', join(root, 'src'))
  expect(created).toMatchObject({
    ok: true,
    value: { node: { kind: 'folder', title: 'src', data: { rootPath: root } } },
  })
})

it.each([
  ['document', () => join(outside, 'secret.md'), 'common.approved_path_required'],
  ['document', () => join(root, 'missing.md'), 'common.invalid_input'],
  ['document', () => join(root, 'src'), 'common.invalid_input'],
  ['folder', () => join(root, 'README.md'), 'common.invalid_input'],
  ['document', () => 'README.md', 'common.invalid_input'],
])('refuses %s %s and writes nothing', async (kind, path, code) => {
  const refused = await create(kind, path())
  expect(refused).toMatchObject({ ok: false, error: { code } })
  const listed = await invoke('query', 'node.list', { projectId: 'project' })
  expect(listed).toMatchObject({ ok: true, value: { nodes: [] } })
})
