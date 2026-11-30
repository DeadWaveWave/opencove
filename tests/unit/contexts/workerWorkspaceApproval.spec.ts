import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApprovedWorkspaceStoreForPath } from '../../../src/contexts/workspace/infrastructure/approval/ApprovedWorkspaceStoreCore'
import { createWorkerWorkspaceApproval } from '../../../src/contexts/workspace/infrastructure/approval/WorkerWorkspaceApproval'

describe('Main workspace approval writer', () => {
  let directory: string
  let storePath: string

  beforeEach(async () => {
    directory = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'opencove-main-approval-')))
    if (process.platform === 'win32') {
      directory = directory.toLowerCase()
    }
    storePath = join(directory, 'approved-workspaces.json')
  })

  afterEach(async () => {
    await fs.rm(directory, { recursive: true, force: true })
  })

  it('only caches in Main when the Worker accepts the approval', async () => {
    const local = createApprovedWorkspaceStoreForPath(storePath)
    const approveInWorker = vi.fn(async () => true)
    const root = join(directory, 'project')

    await createWorkerWorkspaceApproval(local, approveInWorker).registerRoot(root)

    expect(approveInWorker).toHaveBeenCalledWith(root)
    expect(await local.isPathApproved(join(root, 'child'))).toBe(true)
    await expect(fs.readFile(storePath, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it.each([
    ['unavailable or rejects the approval', async () => false],
    [
      'disconnected',
      async () => {
        throw new Error('connection lost')
      },
    ],
  ])('persists locally when the Worker is %s', async (_outcome, approveInWorker) => {
    const local = createApprovedWorkspaceStoreForPath(storePath)
    const root = join(directory, 'project')

    await createWorkerWorkspaceApproval(local, approveInWorker).registerRoot(root)

    expect(await local.isPathApproved(root)).toBe(true)
    expect(JSON.parse(await fs.readFile(storePath, 'utf8')).roots).toEqual([root])
  })
})
