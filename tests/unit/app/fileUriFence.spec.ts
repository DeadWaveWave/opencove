// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { assertFileUriWithinRootUri } from '../../../src/app/main/controlSurface/topology/fileUriScope'
import { MOUNT_PATH_SCOPE_ROWS } from '../shared/mountPathScope.table'

function fence(root: string, uri: string) {
  assertFileUriWithinRootUri({ rootUri: root, uri, debugMessage: 'Outside mount' })
}

// The fence accepts exactly what the shared table calls `exact`: it never folds a path segment.
describe('mount fence', () => {
  it.each(MOUNT_PATH_SCOPE_ROWS)('follows the shared table: $name', row => {
    if (row.expected === 'exact') {
      expect(() => fence(row.root, row.path)).not.toThrow()
      return
    }
    expect(() => fence(row.root, row.path)).toThrowError(
      expect.objectContaining({
        code: 'common.invalid_input',
        params: { reason: 'outside_mount' },
      }),
    )
  })

  it('refuses the case-sensitive sibling of a Windows root and accepts the rebased path', () => {
    expect(() => fence('file:///C:/work/Repo', 'file:///C:/work/repo/secret.txt')).toThrow()
    expect(() => fence('file:///C:/work/Repo', 'file:///C:/work/Repo/secret.txt')).not.toThrow()
  })

  it('accepts a different drive-letter case in file URIs', () => {
    expect(() => fence('file:///C:/Repo', 'file:///c:/Repo/sub')).not.toThrow()
  })
})
