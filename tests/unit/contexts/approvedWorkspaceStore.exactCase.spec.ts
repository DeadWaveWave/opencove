import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApprovedWorkspaceStoreForPath } from '../../../src/contexts/workspace/infrastructure/approval/ApprovedWorkspaceStoreCore'

// #901: on win32 an approved root is compared by exact resolved segments. Only the drive letter and
// the UNC host/share fold. The win32 rule runs here on any platform through the store's `platform`,
// `realpath` and `readdir` seams over a fake volume.

class FakeVolume {
  public readonly dirs: string[]

  public constructor(
    dirs: string[],
    private readonly caseInsensitive: boolean,
  ) {
    this.dirs = [...dirs]
  }

  private static split(path: string): { drive: string; rest: string } {
    const { root } = win32.parse(path)
    return { drive: root.toLowerCase(), rest: path.slice(root.length) }
  }

  private find(path: string): string | null {
    const wanted = FakeVolume.split(win32.resolve(path))
    for (const dir of this.dirs) {
      const candidate = FakeVolume.split(dir)
      const sameRest = this.caseInsensitive
        ? candidate.rest.toLowerCase() === wanted.rest.toLowerCase()
        : candidate.rest === wanted.rest
      if (candidate.drive === wanted.drive && sameRest) {
        return dir
      }
    }
    return null
  }

  public readonly realpath = async (path: string): Promise<string> => {
    const found = this.find(path)
    if (found === null) {
      throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' })
    }
    return found
  }

  public readonly readdir = async (path: string): Promise<string[]> => {
    const parent = this.find(path)
    if (parent === null) {
      throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' })
    }
    return this.dirs
      .filter(dir => dir !== parent && win32.dirname(dir) === parent)
      .map(dir => win32.basename(dir))
  }
}

describe('approved workspace store: exact segment comparison (#901)', () => {
  let directory: string
  let storePath: string

  beforeEach(async () => {
    directory = await fs.mkdtemp(join(tmpdir(), 'opencove-approval-exact-'))
    storePath = join(directory, 'approved-workspaces.json')
  })

  afterEach(async () => {
    await fs.rm(directory, { recursive: true, force: true })
  })

  const open = (volume: FakeVolume) =>
    createApprovedWorkspaceStoreForPath(storePath, {
      platform: 'win32',
      realpath: volume.realpath,
      readdir: volume.readdir,
    })

  const readFile = async (): Promise<{
    version: number
    spelling?: string
    roots: string[]
    pendingFoldedRoots?: string[]
  }> => JSON.parse(await fs.readFile(storePath, 'utf8'))

  const caseSensitive = (...dirs: string[]) => new FakeVolume(['C:\\', 'C:\\work', ...dirs], false)
  const caseInsensitive = (...dirs: string[]) => new FakeVolume(['C:\\', 'C:\\work', ...dirs], true)

  it('V1: a case-sibling of an approved folder is not inside it', async () => {
    const store = open(caseSensitive('C:\\work\\Repo', 'C:\\work\\repo'))
    await store.registerRoot('C:\\work\\Repo')

    expect(await store.isPathApproved('C:\\work\\repo\\secret.txt')).toBe(false)
    expect(await store.isPathApproved('C:\\work\\Repo\\a')).toBe(true)
    expect(await store.isPathApproved('C:\\work\\Repo')).toBe(true)
  })

  it('V2: the lexical fast path does not approve the sibling when realpath fails', async () => {
    const store = createApprovedWorkspaceStoreForPath(storePath, {
      platform: 'win32',
      realpath: async () => {
        throw new Error('ENOENT')
      },
      readdir: async () => [],
    })
    await store.registerRoot('C:\\work\\Repo')

    expect(await store.isPathApproved('C:\\work\\repo\\x')).toBe(false)
    expect(await store.isPathApproved('C:\\work\\Repo\\x')).toBe(true)
  })

  it('V3: the drive letter and the UNC host/share fold, nothing else does', async () => {
    const drive = open(caseSensitive('C:\\work\\Repo'))
    await drive.registerRoot('C:\\work\\Repo')
    expect(await drive.isPathApproved('c:\\work\\Repo\\x')).toBe(true)
    expect(await drive.isPathApproved('c:\\work\\repo\\x')).toBe(false)
    expect(await drive.isPathApproved('C:/work/Repo/x')).toBe(true)

    await fs.rm(storePath, { force: true })
    const unc = open(new FakeVolume(['\\\\SRV\\share\\', '\\\\SRV\\share\\a'], false))
    await unc.registerRoot('\\\\SRV\\share\\a')
    expect(await unc.isPathApproved('\\\\srv\\Share\\a\\f')).toBe(true)
    expect(await unc.isPathApproved('\\\\SRV\\share\\A\\f')).toBe(false)
  })

  it('V4: a stored lowercase entry is re-resolved to the on-disk spelling', async () => {
    await fs.writeFile(storePath, `${JSON.stringify({ version: 1, roots: ['c:\\work\\repo'] })}\n`)
    const store = open(caseInsensitive('C:\\work\\Repo'))

    expect(await store.isPathApproved('C:\\work\\Repo\\x')).toBe(true)
    expect(await store.isPathApproved('C:\\work\\Other')).toBe(false)
    expect(await readFile()).toEqual({ version: 1, spelling: 'exact', roots: ['C:\\work\\Repo'] })
  })

  it('V5: an ambiguous legacy entry is dropped, in memory and from the file', async () => {
    await fs.writeFile(
      storePath,
      `${JSON.stringify({ version: 1, roots: ['c:\\work\\repo', 'c:\\work\\keep'] })}\n`,
    )
    const store = open(caseSensitive('C:\\work\\Repo', 'C:\\work\\repo', 'C:\\work\\keep'))

    expect(await store.isPathApproved('C:\\work\\repo\\x')).toBe(false)
    expect(await store.isPathApproved('C:\\work\\Repo\\x')).toBe(false)
    expect(await store.isPathApproved('C:\\work\\keep\\x')).toBe(true)

    await store.registerRoot('C:\\work')
    expect((await readFile()).roots).not.toContain('c:\\work\\repo')
    expect(await readFile()).toMatchObject({ spelling: 'exact' })
  })

  it('V6: the missing suffix is compared exactly, the existing part is normalized', async () => {
    const sensitive = open(caseSensitive('C:\\work\\Repo'))
    await sensitive.registerRoot('C:\\work\\Repo')
    expect(await sensitive.isPathApproved('C:\\work\\Repo\\New\\f')).toBe(true)
    expect(await sensitive.isPathApproved('C:\\work\\repo\\new')).toBe(false)

    await fs.rm(storePath, { force: true })
    const insensitive = open(caseInsensitive('C:\\work\\Repo'))
    await insensitive.registerRoot('C:\\work\\Repo')
    expect(await insensitive.isPathApproved('C:\\work\\repo\\new')).toBe(true)
  })

  it('V7: an unresolved legacy entry is retried on the next miss and stays legacy meanwhile', async () => {
    await fs.writeFile(storePath, `${JSON.stringify({ version: 1, roots: ['c:\\share\\proj'] })}\n`)
    const volume = caseInsensitive()
    const store = open(volume)

    expect(await store.isPathApproved('C:\\share\\proj\\x')).toBe(false)
    expect(await readFile()).toEqual({
      version: 1,
      spelling: 'exact',
      roots: [],
      pendingFoldedRoots: ['c:\\share\\proj'],
    })

    volume.dirs.push('C:\\share', 'C:\\share\\Proj')
    expect(await store.isPathApproved('C:\\share\\Proj\\x')).toBe(true)
    // B3: the entry moves into `roots` and the pending list is gone.
    expect(await readFile()).toEqual({ version: 1, spelling: 'exact', roots: ['C:\\share\\Proj'] })
  })

  it('V8: no request is approved that the old folded comparison refused', async () => {
    const volumes = [
      caseSensitive('C:\\work\\Repo', 'C:\\work\\repo', 'C:\\work\\Repo\\Sub'),
      caseInsensitive('C:\\work\\Repo', 'C:\\work\\Repo\\Sub'),
    ]
    const entries = ['c:\\work\\repo', 'C:\\work\\Repo', 'C:\\work\\repo\\sub', 'c:\\work']
    const targets = [
      'C:\\work\\Repo\\Sub\\f',
      'C:\\work\\repo\\sub\\f',
      'C:\\work\\repo\\f',
      'C:\\work\\REPO\\f',
      'c:\\work\\Repo',
      'C:\\work',
      'C:\\workshop',
      'D:\\work\\Repo',
    ]
    const folded = (entry: string, target: string): boolean => {
      const relative = win32.relative(entry.toLowerCase(), win32.resolve(target).toLowerCase())
      return relative === '' || (!relative.startsWith('..') && !win32.isAbsolute(relative))
    }

    for (const volume of volumes) {
      for (const entry of entries) {
        await fs.writeFile(storePath, `${JSON.stringify({ version: 1, roots: [entry] })}\n`)
        const store = open(volume)
        for (const target of targets) {
          const approved = await store.isPathApproved(target)
          if (approved) {
            expect(folded(entry, target), `${entry} -> ${target}`).toBe(true)
          }
        }
      }
    }
  })

  it('writes the exact spelling with the file-level marker', async () => {
    const store = open(caseSensitive('C:\\work\\Repo'))
    await store.registerRoot('C:\\work\\Repo')

    expect(await readFile()).toEqual({ version: 1, spelling: 'exact', roots: ['C:\\work\\Repo'] })
  })

  it('L5: with the marker present entries are compared as stored, never read as legacy', async () => {
    await fs.writeFile(
      storePath,
      `${JSON.stringify({ version: 1, spelling: 'exact', roots: ['C:\\work\\repo'] })}\n`,
    )
    const store = open(caseSensitive('C:\\work\\Repo', 'C:\\work\\repo'))

    expect(await store.isPathApproved('C:\\work\\repo\\x')).toBe(true)
    expect(await store.isPathApproved('C:\\work\\Repo\\x')).toBe(false)
  })

  it('L5: an older build drops the marker on write and the next start migrates again', async () => {
    const volume = caseInsensitive('C:\\work\\Repo')
    await open(volume).registerRoot('C:\\work\\Repo')
    const written = await readFile()
    expect(written.spelling).toBe('exact')

    // What an older build does: it reads, lowercases and rebuilds `{ version, roots }`.
    await fs.writeFile(
      storePath,
      `${JSON.stringify({ version: written.version, roots: written.roots.map(r => r.toLowerCase()) })}\n`,
    )

    const restarted = open(volume)
    expect(await restarted.isPathApproved('C:\\work\\Repo\\x')).toBe(true)
    expect(await readFile()).toEqual({ version: 1, spelling: 'exact', roots: ['C:\\work\\Repo'] })
  })

  it('T2: with realpath failing, the UNC host/share and the drive letter fold and nothing else does', async () => {
    const failing = createApprovedWorkspaceStoreForPath(storePath, {
      platform: 'win32',
      realpath: async () => {
        throw new Error('ENOENT')
      },
      readdir: async () => [],
    })
    await failing.registerRoot('\\\\Server\\Share\\Repo')
    await failing.registerRoot('C:\\Repo')

    expect(await failing.isPathApproved('\\\\server\\share\\Repo\\x')).toBe(true)
    expect(await failing.isPathApproved('\\\\server\\share\\repo\\x')).toBe(false)
    expect(await failing.isPathApproved('c:\\Repo\\x')).toBe(true)
    expect(await failing.isPathApproved('c:\\repo\\x')).toBe(false)
  })

  describe('B3: pending entries are listed explicitly, the rest of the file stays exact', () => {
    it('an exact lowercase root with a case sibling survives next to a pending entry, over two starts', async () => {
      await fs.writeFile(
        storePath,
        `${JSON.stringify({
          version: 1,
          spelling: 'exact',
          roots: ['C:\\work\\repo'],
          pendingFoldedRoots: ['c:\\share\\proj'],
        })}\n`,
      )
      const volume = caseSensitive('C:\\work\\Repo', 'C:\\work\\repo')

      for (let start = 0; start < 2; start += 1) {
        const store = open(volume)
        expect(await store.isPathApproved('C:\\work\\repo\\x'), `start ${start}`).toBe(true)
        expect(await store.isPathApproved('C:\\work\\Repo\\x'), `start ${start}`).toBe(false)
        await store.registerRoot('C:\\other')
      }
      expect((await readFile()).pendingFoldedRoots).toEqual(['c:\\share\\proj'])
      expect((await readFile()).roots).toContain('C:\\work\\repo')
    })

    it('an older build drops the pending list; the roots re-migrate and the pending entry is not approved', async () => {
      const volume = caseInsensitive('C:\\work\\Repo')
      await fs.writeFile(
        storePath,
        `${JSON.stringify({
          version: 1,
          spelling: 'exact',
          roots: ['C:\\work\\Repo'],
          pendingFoldedRoots: ['c:\\share\\proj'],
        })}\n`,
      )
      // An older build reads `roots`, lowercases and rebuilds `{ version, roots }`.
      const written = await readFile()
      await fs.writeFile(
        storePath,
        `${JSON.stringify({ version: written.version, roots: written.roots.map(r => r.toLowerCase()) })}\n`,
      )

      const restarted = open(volume)
      expect(await restarted.isPathApproved('C:\\work\\Repo\\x')).toBe(true)
      expect(await restarted.isPathApproved('C:\\share\\proj\\x')).toBe(false)
      expect(await readFile()).toEqual({ version: 1, spelling: 'exact', roots: ['C:\\work\\Repo'] })
    })
  })

  describe('P-C: a root registered for adoption must have been written', () => {
    it('registerRootOrThrow rejects when the file cannot be written, registerRoot stays silent', async () => {
      const blocked = join(directory, 'blocker')
      await fs.writeFile(blocked, 'a file, not a directory')
      const store = createApprovedWorkspaceStoreForPath(join(blocked, 'approved.json'))

      await expect(store.registerRoot(join(directory, 'a'))).resolves.toBeUndefined()
      await expect(store.registerRootOrThrow(join(directory, 'b'))).rejects.toThrow()
    })

    it('registerRootOrThrow resolves when written, and when already approved', async () => {
      const store = createApprovedWorkspaceStoreForPath(storePath)
      await store.registerRootOrThrow(join(directory, 'a'))
      await store.registerRootOrThrow(join(directory, 'a', 'child'))
      expect(await store.isPathApproved(join(directory, 'a', 'child'))).toBe(true)
    })
  })
})
