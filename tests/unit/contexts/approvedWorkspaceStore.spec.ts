import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApprovedWorkspaceStoreForPath } from '../../../src/contexts/workspace/infrastructure/approval/ApprovedWorkspaceStoreCore'

describe('approved workspace store across processes', () => {
  let directory: string
  let storePath: string

  beforeEach(async () => {
    directory = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'opencove-approval-')))
    if (process.platform === 'win32') {
      directory = directory.toLowerCase()
    }
    storePath = join(directory, 'approved-workspaces.json')
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await fs.rm(directory, { recursive: true, force: true })
  })

  it('refreshes a loaded store after another process approves a root', async () => {
    const main = createApprovedWorkspaceStoreForPath(storePath)
    const worker = createApprovedWorkspaceStoreForPath(storePath)
    const target = join(directory, 'project', 'child')
    expect(await main.isPathApproved(target)).toBe(false)

    await worker.registerRoot(join(directory, 'project'))

    expect(await main.isPathApproved(target)).toBe(true)
    expect(await main.isPathApproved(join(directory, 'project-sibling'))).toBe(false)
  })

  it('merges previously persisted roots before writing a stale cache', async () => {
    const main = createApprovedWorkspaceStoreForPath(storePath)
    const worker = createApprovedWorkspaceStoreForPath(storePath)
    await main.isPathApproved(directory)
    await worker.isPathApproved(directory)

    await main.registerRoot(join(directory, 'one'))
    await worker.registerRoot(join(directory, 'two'))

    const snapshot = JSON.parse(await fs.readFile(storePath, 'utf8'))
    expect(snapshot.roots.sort()).toEqual([join(directory, 'one'), join(directory, 'two')])
    expect(await main.isPathApproved(join(directory, 'two'))).toBe(true)
    expect(await worker.isPathApproved(join(directory, 'one'))).toBe(true)
  })

  it('keeps hits in memory and does not re-read an unchanged file on misses', async () => {
    const store = createApprovedWorkspaceStoreForPath(storePath)
    await store.registerRoot(join(directory, 'project'))
    const readFile = vi.spyOn(fs, 'readFile')
    const stat = vi.spyOn(fs, 'stat')
    const realpath = vi.spyOn(fs, 'realpath')

    expect(await store.isPathApproved(join(directory, 'project', 'child'))).toBe(true)
    expect(readFile).not.toHaveBeenCalled()
    expect(stat).not.toHaveBeenCalled()
    expect(realpath).not.toHaveBeenCalled()

    expect(await store.isPathApproved(join(directory, 'unapproved'))).toBe(false)
    expect(await store.isPathApproved(join(directory, 'unapproved'))).toBe(false)
    expect(readFile).not.toHaveBeenCalled()
  })

  it('merges refreshed approvals without removing previously cached roots', async () => {
    const store = createApprovedWorkspaceStoreForPath(storePath)
    const originalRoot = join(directory, 'original')
    const addedRoot = join(directory, 'added')
    await store.registerRoot(originalRoot)
    await fs.writeFile(storePath, JSON.stringify({ version: 1, roots: [addedRoot] }))

    expect(await store.isPathApproved(addedRoot)).toBe(true)
    expect(await store.isPathApproved(originalRoot)).toBe(true)
  })

  it('keeps the last complete file and cleans temporary files when replacement fails', async () => {
    const store = createApprovedWorkspaceStoreForPath(storePath)
    const originalRoot = join(directory, 'original')
    await store.registerRoot(originalRoot)
    const rename = vi.spyOn(fs, 'rename').mockRejectedValueOnce(new Error('read-only disk'))
    const addedRoot = join(directory, 'added')

    await expect(store.registerRoot(addedRoot)).resolves.toBeUndefined()

    expect(JSON.parse(await fs.readFile(storePath, 'utf8')).roots).toEqual([originalRoot])
    expect(rename).toHaveBeenCalledWith(expect.stringContaining(`${storePath}.`), storePath)
    expect(await fs.readdir(directory)).toEqual(['approved-workspaces.json'])
    expect(await store.isPathApproved(addedRoot)).toBe(true)
  })

  // #427: approving the roots of a written state, in one snapshot write.
  it.each([
    ['child first', ['a/b', 'a']],
    ['parent first', ['a', 'a/b']],
  ])('persists only the covering root of a batch (%s)', async (_order, relative) => {
    const store = createApprovedWorkspaceStoreForPath(storePath)

    await store.registerRoots?.(relative.map(path => join(directory, path)))

    expect(JSON.parse(await fs.readFile(storePath, 'utf8')).roots).toEqual([join(directory, 'a')])
    expect(await store.isPathApproved(join(directory, 'a', 'b'))).toBe(true)
  })

  it('ignores empty roots in a batch and writes nothing', async () => {
    const store = createApprovedWorkspaceStoreForPath(storePath)

    await store.registerRoots?.(['', '  '])

    expect(await fs.readdir(directory)).toEqual([])
    expect(await store.isPathApproved(directory)).toBe(false)
  })
})
