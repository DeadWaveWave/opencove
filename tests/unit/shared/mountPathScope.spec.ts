import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  classifyPathWithinRoot,
  isSameScopePath,
  parseScopePath,
  rebaseOntoRoot,
} from '@shared/utils/mountPathScope'
import { MOUNT_PATH_SCOPE_ROWS } from './mountPathScope.table'

describe('mount path scope', () => {
  it.each(MOUNT_PATH_SCOPE_ROWS)('classifies: $name', row => {
    expect(classifyPathWithinRoot(row.root, row.path)).toBe(row.expected)
  })

  it.each(MOUNT_PATH_SCOPE_ROWS.filter(row => row.expected !== 'outside'))(
    'rebases only what it accepts: $name',
    row => {
      if (row.rebased !== undefined) {
        expect(rebaseOntoRoot(row.root, row.path)).toBe(row.rebased)
      }
      if (row.expected === 'exact' || row.rebased !== undefined) {
        const target = row.rebased ?? row.path
        expect(classifyPathWithinRoot(row.root, target)).toBe('exact')
      }
    },
  )

  it.each(MOUNT_PATH_SCOPE_ROWS.filter(row => row.expected === 'outside'))(
    'refuses to rebase an outside path: $name',
    row => {
      expect(rebaseOntoRoot(row.root, row.path)).toBeNull()
    },
  )

  it('rebases a case-sensitive-directory sibling onto the root, never out of it', () => {
    const rebased = rebaseOntoRoot('C:\\work\\Repo', 'C:\\work\\repo\\secret.txt')
    expect(rebased).toBe('C:\\work\\Repo\\secret.txt')
    expect(classifyPathWithinRoot('C:\\work\\Repo', rebased as string)).toBe('exact')
  })

  it('keeps no spelling to return to when the root is a URI', () => {
    expect(rebaseOntoRoot('file:///C:/Repo', 'C:\\repo\\x')).toBeNull()
    expect(rebaseOntoRoot('file:///C:/Repo', 'file:///C:/repo/x')).toBeNull()
  })

  it('keeps the separator style of the root when rebasing', () => {
    expect(rebaseOntoRoot('C:/Repo', 'C:\\repo\\a\\b')).toBe('C:/Repo/a/b')
    expect(rebaseOntoRoot('C:\\Repo\\', 'c:\\repo\\a')).toBe('C:\\Repo\\a')
    expect(rebaseOntoRoot('C:\\Repo', 'C:\\repo')).toBe('C:\\Repo')
  })

  it('parses shapes by their form', () => {
    expect(parseScopePath('C:\\Repo\\x')).toMatchObject({ kind: 'drive', segments: ['Repo', 'x'] })
    expect(parseScopePath('file:///c:/Repo')).toMatchObject({ kind: 'drive', segments: ['Repo'] })
    expect(parseScopePath('//srv/Share/a')).toMatchObject({ kind: 'unc', anchor: 'srv' })
    expect(parseScopePath('/repo/a')).toMatchObject({ kind: 'posix', segments: ['repo', 'a'] })
    expect(parseScopePath('/c:/x')).toMatchObject({ kind: 'posix' })
    expect(parseScopePath('')).toBeNull()
    expect(parseScopePath('relative/path')).toBeNull()
    expect(parseScopePath('C:Repo')).toBeNull()
    expect(parseScopePath('https://example.test/x')).toBeNull()
  })

  it('compares paths for equality with the same folding as the resolver', () => {
    expect(isSameScopePath('C:\\Repo\\', 'c:/repo')).toBe(true)
    expect(isSameScopePath('/Repo', '/repo')).toBe(false)
    expect(isSameScopePath('C:\\Repo', 'C:\\Repo\\sub')).toBe(false)
    expect(isSameScopePath('', '')).toBe(false)
  })

  describe('the host operating system never decides', () => {
    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it.each(['win32', 'darwin', 'linux'] as const)(
      'gives the table the same answers on %s',
      platform => {
        const original = Object.getOwnPropertyDescriptor(process, 'platform')
        Object.defineProperty(process, 'platform', { value: platform, configurable: true })
        try {
          for (const row of MOUNT_PATH_SCOPE_ROWS) {
            expect(classifyPathWithinRoot(row.root, row.path), `${platform}: ${row.name}`).toBe(
              row.expected,
            )
          }
        } finally {
          if (original) {
            Object.defineProperty(process, 'platform', original)
          }
        }
      },
    )
  })
})
