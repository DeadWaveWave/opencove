import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApprovedRootsAdoptionMarker } from '../../../src/contexts/workspace/infrastructure/approval/ApprovedRootsAdoption'
import { createPersistedWorkspaceApprovalGate } from '../../../src/contexts/workspace/infrastructure/approval/PersistedWorkspaceApproval'

// #889: data never approves a root. The gate approves the roots in persisted state once (the
// adoption of state written before this rule), and again only when Main finds its approvals file
// lost. A state write, a sync or a restart approves nothing.

function stateWith(...paths: string[]) {
  return {
    activeWorkspaceId: 'w0',
    workspaces: paths.map((path, index) => ({
      id: `w${index}`,
      name: `W${index}`,
      path,
      nodes: [],
      spaces: [],
    })),
  }
}

describe('startup adoption of persisted roots (#889)', () => {
  let directory: string
  let markerPath: string
  let storePath: string

  beforeEach(async () => {
    directory = await fs.mkdtemp(join(tmpdir(), 'opencove-adoption-'))
    markerPath = join(directory, 'approved-roots-adoption.json')
    storePath = join(directory, 'approved-workspaces.json')
  })

  afterEach(async () => {
    await fs.rm(directory, { recursive: true, force: true })
  })

  const store = () => {
    const approved = new Set<string>()
    return {
      approved,
      registerRoot: vi.fn(async (rootPath: string) => {
        approved.add(rootPath)
      }),
      isPathApproved: vi.fn(async (targetPath: string) => approved.has(targetPath)),
    }
  }
  const marker = () => createApprovedRootsAdoptionMarker({ markerPath, storePath })
  const markerExists = async () =>
    await fs.access(markerPath).then(
      () => true,
      () => false,
    )

  it('V10: with the marker present a root only written to state stays unapproved', async () => {
    await fs.writeFile(markerPath, JSON.stringify({ version: 1, adoptedAt: 1, storeFile: false }))
    const approvedWorkspaces = store()
    const gate = createPersistedWorkspaceApprovalGate({
      approvedWorkspaces,
      adoption: marker(),
      readAppState: async () => stateWith('/tmp/renderer-only'),
    })

    await gate.ready

    expect(approvedWorkspaces.registerRoot).not.toHaveBeenCalled()
    expect(await gate.approvedWorkspaces.isPathApproved('/tmp/renderer-only')).toBe(false)
  })

  it('without an adoption port the gate approves no persisted root at all', async () => {
    const approvedWorkspaces = store()
    const gate = createPersistedWorkspaceApprovalGate({
      approvedWorkspaces,
      readAppState: async () => stateWith('/tmp/renderer-only'),
      extraRoots: ['/tmp/test-root'],
    })

    await gate.ready

    expect([...approvedWorkspaces.approved]).toEqual(['/tmp/test-root'])
  })

  it('V11: the first start adopts every project and Space directory once, then writes the marker', async () => {
    const approvedWorkspaces = store()
    const state = {
      activeWorkspaceId: 'w0',
      workspaces: [
        {
          id: 'w0',
          name: 'A',
          path: '/tmp/a',
          nodes: [],
          spaces: [{ id: 's', name: 'S', directoryPath: '/tmp/a/wt', nodeIds: [] }],
        },
        { id: 'w1', name: 'B', path: '/tmp/b', nodes: [], spaces: [] },
        { id: 'w2', name: 'C', path: '/tmp/c', nodes: [], spaces: [] },
      ],
    }

    const gate = createPersistedWorkspaceApprovalGate({
      approvedWorkspaces,
      adoption: marker(),
      readAppState: async () => state,
    })
    await gate.ready

    expect([...approvedWorkspaces.approved].sort()).toEqual([
      '/tmp/a',
      '/tmp/a/wt',
      '/tmp/b',
      '/tmp/c',
    ])
    expect(JSON.parse(await fs.readFile(markerPath, 'utf8'))).toMatchObject({
      version: 1,
      adoptedAt: expect.any(Number),
    })

    const second = store()
    const restarted = createPersistedWorkspaceApprovalGate({
      approvedWorkspaces: second,
      adoption: marker(),
      readAppState: async () => state,
    })
    await restarted.ready
    expect(second.registerRoot).not.toHaveBeenCalled()
  })

  it('V11: a failed state read writes no marker and the next check adopts', async () => {
    const approvedWorkspaces = store()
    const readAppState = vi
      .fn()
      .mockRejectedValueOnce(new Error('Storage is unavailable'))
      .mockResolvedValue(stateWith('/tmp/a'))
    const onError = vi.fn()
    const gate = createPersistedWorkspaceApprovalGate({
      approvedWorkspaces,
      adoption: marker(),
      readAppState,
      onError,
    })

    await gate.ready
    expect(onError).toHaveBeenCalledTimes(1)
    expect(await markerExists()).toBe(false)

    expect(await gate.approvedWorkspaces.isPathApproved('/tmp/a')).toBe(true)
    expect(await markerExists()).toBe(true)
  })

  it('V11: a fresh install with an empty state writes the marker', async () => {
    const gate = createPersistedWorkspaceApprovalGate({
      approvedWorkspaces: store(),
      adoption: marker(),
      readAppState: async () => null,
    })
    await gate.ready
    expect(await markerExists()).toBe(true)
  })

  it('M12: the marker is written only after every root was approved', async () => {
    const approvedWorkspaces = store()
    approvedWorkspaces.registerRoot.mockImplementation(async (rootPath: string) => {
      if (rootPath === '/tmp/b') {
        throw new Error('Worker refused')
      }
      approvedWorkspaces.approved.add(rootPath)
    })
    const onError = vi.fn()
    const gate = createPersistedWorkspaceApprovalGate({
      approvedWorkspaces,
      adoption: marker(),
      readAppState: async () => stateWith('/tmp/a', '/tmp/b'),
      onError,
    })

    await gate.ready

    expect(onError).toHaveBeenCalledTimes(1)
    expect(await markerExists()).toBe(false)
  })

  describe('L3: a lost approvals file adopts again', () => {
    const adoptOnce = async () => {
      await createPersistedWorkspaceApprovalGate({
        approvedWorkspaces: store(),
        adoption: marker(),
        readAppState: async () => stateWith('/tmp/a'),
      }).ready
    }

    it('adopts again when the file Main can see was there and is now missing', async () => {
      await fs.writeFile(storePath, `${JSON.stringify({ version: 1, roots: ['/tmp/a'] })}\n`)
      await adoptOnce()
      await fs.rm(storePath)

      const approvedWorkspaces = store()
      await createPersistedWorkspaceApprovalGate({
        approvedWorkspaces,
        adoption: marker(),
        readAppState: async () => stateWith('/tmp/a', '/tmp/b'),
      }).ready

      expect([...approvedWorkspaces.approved].sort()).toEqual(['/tmp/a', '/tmp/b'])
    })

    it('adopts again when the file is unreadable', async () => {
      await fs.writeFile(storePath, `${JSON.stringify({ version: 1, roots: ['/tmp/a'] })}\n`)
      await adoptOnce()
      await fs.writeFile(storePath, '{ not json')

      const approvedWorkspaces = store()
      await createPersistedWorkspaceApprovalGate({
        approvedWorkspaces,
        adoption: marker(),
        readAppState: async () => stateWith('/tmp/a'),
      }).ready

      expect([...approvedWorkspaces.approved]).toEqual(['/tmp/a'])
    })

    it('does not adopt again while the file is readable', async () => {
      await fs.writeFile(storePath, `${JSON.stringify({ version: 1, roots: ['/tmp/a'] })}\n`)
      await adoptOnce()

      const approvedWorkspaces = store()
      await createPersistedWorkspaceApprovalGate({
        approvedWorkspaces,
        adoption: marker(),
        readAppState: async () => stateWith('/tmp/a', '/tmp/renderer-only'),
      }).ready

      expect(approvedWorkspaces.registerRoot).not.toHaveBeenCalled()
    })

    it('does not treat a file that never existed (nothing approved yet) as lost', async () => {
      await adoptOnce()
      expect(await markerExists()).toBe(true)

      const approvedWorkspaces = store()
      await createPersistedWorkspaceApprovalGate({
        approvedWorkspaces,
        adoption: marker(),
        readAppState: async () => stateWith('/tmp/renderer-only'),
      }).ready

      expect(approvedWorkspaces.registerRoot).not.toHaveBeenCalled()
    })

    it('does not look at a store file when Main cannot see the Worker file (remote Worker)', async () => {
      await fs.writeFile(storePath, `${JSON.stringify({ version: 1, roots: ['/tmp/a'] })}\n`)
      await createPersistedWorkspaceApprovalGate({
        approvedWorkspaces: store(),
        adoption: createApprovedRootsAdoptionMarker({ markerPath, storePath: null }),
        readAppState: async () => stateWith('/tmp/a'),
      }).ready
      await fs.rm(storePath)

      const approvedWorkspaces = store()
      await createPersistedWorkspaceApprovalGate({
        approvedWorkspaces,
        adoption: createApprovedRootsAdoptionMarker({ markerPath, storePath: null }),
        readAppState: async () => stateWith('/tmp/a'),
      }).ready

      expect(approvedWorkspaces.registerRoot).not.toHaveBeenCalled()
    })
  })
})
