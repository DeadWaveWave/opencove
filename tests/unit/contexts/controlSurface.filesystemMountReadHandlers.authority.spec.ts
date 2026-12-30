import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import type { ControlSurfaceContext } from '../../../src/app/main/controlSurface/types'
import { registerFilesystemHandlers } from '../../../src/app/main/controlSurface/handlers/filesystemHandlers'
import { registerFilesystemMountHandlers } from '../../../src/app/main/controlSurface/handlers/filesystemMountHandlers'
import { createApprovedWorkspaceStoreForPath } from '../../../src/contexts/workspace/infrastructure/approval/ApprovedWorkspaceStoreCore'
import { toFileUri } from '../../../src/contexts/filesystem/domain/fileUri'

// #888 pins the authority the explorer relies on. A Space whose directory is outside its mount reads
// through the unmounted route; that route is no wider than the approval gate, and the mount route
// still refuses what is outside the mount root. No read handler changed for this.

const ctx: ControlSurfaceContext = { now: () => new Date('2026-03-27T00:00:00.000Z') }

describe('filesystem read authority around a mount', () => {
  let base: string
  let mountRoot: string
  let outside: string

  beforeAll(async () => {
    base = await mkdtemp(join(tmpdir(), 'opencove-test-authority-'))
    mountRoot = join(base, 'project')
    outside = join(base, 'outside')
    await mkdir(mountRoot)
    await mkdir(outside)
    await writeFile(join(mountRoot, 'inside.md'), 'in', 'utf8')
    await writeFile(join(outside, 'hello.md'), 'out', 'utf8')
  })
  afterAll(async () => {
    await rm(base, { recursive: true, force: true })
  })

  async function createSubject(approvedRoots: string[]) {
    const approved = createApprovedWorkspaceStoreForPath(
      join(base, `approved-${Math.random()}.json`),
    )
    for (const root of approvedRoots) {
      await approved.registerRoot(root)
    }
    const controlSurface = createControlSurface()
    registerFilesystemHandlers(controlSurface, { approvedWorkspaces: approved })
    registerFilesystemMountHandlers(controlSurface, {
      approvedWorkspaces: approved,
      topology: {
        resolveMountTarget: async () => ({
          mountId: 'mount-1',
          targetId: 'target-1',
          endpointId: 'local',
          rootPath: mountRoot,
          rootUri: toFileUri(mountRoot),
        }),
        checkMountCanonicalRoot: async () => null,
      } as never,
    })
    return controlSurface
  }

  const readInMount = (
    controlSurface: Awaited<ReturnType<typeof createSubject>>,
    directory: string,
  ) =>
    controlSurface.invoke(ctx, {
      kind: 'query',
      id: 'filesystem.readDirectoryInMount',
      payload: { mountId: 'mount-1', uri: toFileUri(directory) },
    })

  const readUnmounted = (
    controlSurface: Awaited<ReturnType<typeof createSubject>>,
    directory: string,
  ) =>
    controlSurface.invoke(ctx, {
      kind: 'query',
      id: 'filesystem.readDirectory',
      payload: { uri: toFileUri(directory) },
    })

  it('refuses an approved directory outside the mount root through the mount route', async () => {
    const subject = await createSubject([mountRoot, outside])
    const result = await readInMount(subject, outside)
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'common.invalid_input', params: { reason: 'outside_mount' } },
    })
  })

  it('refuses an unapproved directory inside the mount root through the mount route', async () => {
    const subject = await createSubject([])
    const result = await readInMount(subject, mountRoot)
    expect(result).toMatchObject({ ok: false, error: { code: 'common.approved_path_required' } })
  })

  it('refuses an unapproved directory through the unmounted route', async () => {
    const subject = await createSubject([mountRoot])
    const result = await readUnmounted(subject, outside)
    expect(result).toMatchObject({ ok: false, error: { code: 'common.approved_path_required' } })
  })

  it('lists an approved directory outside the mount root through the unmounted route', async () => {
    const subject = await createSubject([mountRoot, outside])
    const result = await readUnmounted(subject, outside)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.value.entries.map((entry: { name: string }) => entry.name)).toEqual([
        'hello.md',
      ])
    }
  })
})
