// @vitest-environment node
import { pathToFileURL } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { fromFileUri, toFileUri } from '../../../src/contexts/filesystem/domain/fileUri'
import {
  fenceMountUri,
  fenceUriWithinRoot,
  resolveMountUri,
} from '../../../src/app/main/controlSurface/topology/fileUriScope'
import { MOUNT_PATH_SCOPE_ROWS, MOUNT_ROOT_ALIAS_ROWS } from '../shared/mountPathScope.table'

// The fence accepts exactly what the shared table calls `exact`: it never folds a path segment.
describe('mount fence', () => {
  it.each(MOUNT_PATH_SCOPE_ROWS)('follows the shared table: $name', row => {
    expect(fenceUriWithinRoot(row.root, row.path)).toBe(row.expected === 'exact' ? row.path : null)
  })

  it('refuses the case-sensitive sibling of a Windows root and accepts the rebased path', () => {
    const root = 'file:///C:/work/Repo'
    expect(fenceUriWithinRoot(root, 'file:///C:/work/repo/secret.txt')).toBeNull()
    expect(fenceUriWithinRoot(root, 'file:///C:/work/Repo/secret.txt')).toBe(
      'file:///C:/work/Repo/secret.txt',
    )
  })

  it('accepts a different drive-letter case in file URIs', () => {
    expect(fenceUriWithinRoot('file:///C:/Repo', 'file:///c:/Repo/sub')).toBe('file:///c:/Repo/sub')
  })
})

describe('mount fence of a symlinked root (#995)', () => {
  it.each(MOUNT_ROOT_ALIAS_ROWS)('answers in the mount’s spelling or refuses: $name', row => {
    const mount = { ...row, rootUri: toFileUri(row.rootPath) }
    const answer = fenceMountUri(
      mount,
      row.path.startsWith('/')
        ? pathToFileURL(row.path, { windows: false }).href
        : toFileUri(row.path),
    )
    expect(answer).toBe(row.spelled === null ? null : toFileUri(row.spelled))
    if (answer !== null && row.spelled !== null) {
      expect(fromFileUri(answer)).toBe(fromFileUri(toFileUri(row.spelled)))
      expect(fenceUriWithinRoot(mount.rootUri, answer)).toBe(answer)
    }
  })

  const target = {
    mountId: 'mount-1',
    endpointId: 'remote-1',
    rootPath: '/home/me/project',
    rootUri: 'file:///home/me/project',
  }

  it('asks for the real root only when the path is not in the mount’s own spelling', async () => {
    const checkMountCanonicalRoot = vi.fn(async () => '/data/me/project')
    const topology = { checkMountCanonicalRoot }

    expect(await resolveMountUri({ topology, target, uri: 'file:///home/me/project/a.md' })).toBe(
      'file:///home/me/project/a.md',
    )
    expect(checkMountCanonicalRoot).not.toHaveBeenCalled()
    expect(await resolveMountUri({ topology, target, uri: 'file:///data/me/project/a.md' })).toBe(
      'file:///home/me/project/a.md',
    )
    expect(checkMountCanonicalRoot).toHaveBeenCalledWith(target)
  })

  it('decides with the checked real root, not with the one a caller holds', async () => {
    const topology = { checkMountCanonicalRoot: async () => null }
    expect(
      await resolveMountUri({
        topology,
        target: { ...target, canonicalRootPath: '/data/me/project' } as typeof target,
        uri: 'file:///data/me/project/a.md',
      }),
    ).toBeNull()
  })
})
