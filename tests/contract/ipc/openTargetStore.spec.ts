import { mkdtemp, readFile, readdir, rename, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createOpenTargetStoreForPath,
  type OpenTargetStoreFs,
} from '../../../src/contexts/workspace/infrastructure/openers/OpenTargetStore'
import type { OpenTarget } from '../../../src/shared/contracts/dto'

const sample: OpenTarget = {
  id: 'one',
  name: 'Rider',
  program: 'rider64.exe',
  args: ['{match:*.sln}'],
  enabled: true,
}

describe('OpenTargetStore', () => {
  let directory: string
  let filePath: string

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'opencove-open-targets-'))
    filePath = join(directory, 'open-targets.json')
  })

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  it('starts empty when the file does not exist', async () => {
    const store = createOpenTargetStoreForPath(filePath)
    expect(await store.read()).toEqual({ targets: [], recoveredFromCorruption: false })
  })

  it('writes the documented format and reads it back', async () => {
    const store = createOpenTargetStoreForPath(filePath)
    await store.write([sample])

    expect(JSON.parse(await readFile(filePath, 'utf8'))).toEqual({ version: 1, targets: [sample] })
    expect(await store.read()).toEqual({ targets: [sample], recoveredFromCorruption: false })
  })

  it('leaves no temporary file behind', async () => {
    const store = createOpenTargetStoreForPath(filePath)
    await store.write([sample])
    await store.write([])

    expect(await readdir(directory)).toEqual(['open-targets.json'])
  })

  it('keeps the last write when several writes race', async () => {
    const store = createOpenTargetStoreForPath(filePath)
    await Promise.all([
      store.write([{ ...sample, id: 'a' }]),
      store.write([{ ...sample, id: 'b' }]),
      store.write([{ ...sample, id: 'c' }]),
    ])

    expect((await store.read()).targets.map(target => target.id)).toEqual(['c'])
  })

  it('sets a corrupt file aside, starts empty and says so until the next write', async () => {
    await writeFile(filePath, '{ not json', 'utf8')
    const store = createOpenTargetStoreForPath(filePath)

    expect(await store.read()).toEqual({ targets: [], recoveredFromCorruption: true })

    const files = (await readdir(directory)).sort()
    expect(files).toHaveLength(1)
    expect(files[0]).toMatch(/^open-targets\.json\.corrupt-\d+$/)
    expect(await readFile(join(directory, files[0]), 'utf8')).toBe('{ not json')

    // Every later read says so too (the Space menu reads the list far more often than Settings
    // does and must not use the notice up), until a write replaces the list.
    expect(await store.read()).toEqual({ targets: [], recoveredFromCorruption: true })
    expect(await store.read()).toEqual({ targets: [], recoveredFromCorruption: true })

    await store.write([sample])
    expect(await store.read()).toEqual({ targets: [sample], recoveredFromCorruption: false })
  })

  it('treats a wrong shape as corruption too', async () => {
    await writeFile(filePath, JSON.stringify({ version: 1, targets: 'nope' }), 'utf8')
    const store = createOpenTargetStoreForPath(filePath)

    expect((await store.read()).recoveredFromCorruption).toBe(true)
  })

  it('drops invalid entries but keeps the valid ones, without calling it corruption', async () => {
    await writeFile(
      filePath,
      JSON.stringify({
        version: 1,
        targets: [sample, { id: 'bad', name: '', program: 'x', args: [], enabled: true }],
      }),
      'utf8',
    )
    const store = createOpenTargetStoreForPath(filePath)

    expect(await store.read()).toEqual({ targets: [sample], recoveredFromCorruption: false })
  })

  it('does not run a stored entry whose arguments are not strings', async () => {
    await writeFile(
      filePath,
      JSON.stringify({
        version: 1,
        targets: [
          { ...sample, args: [{ evil: true }] },
          { ...sample, id: 'two', args: ['{nope}'] },
        ],
      }),
      'utf8',
    )
    const store = createOpenTargetStoreForPath(filePath)

    expect((await store.read()).targets).toEqual([])
  })

  describe('read errors', () => {
    const realFs: OpenTargetStoreFs = { readFile, writeFile, rename, rm, mkdir }

    it.each(['EBUSY', 'EPERM', 'EACCES', 'EIO'])(
      'does not call a %s read an empty list: it fails, and the stored list stays',
      async code => {
        await writeFile(filePath, JSON.stringify({ version: 1, targets: [sample] }), 'utf8')
        const failing: OpenTargetStoreFs = {
          ...realFs,
          readFile: async () => {
            throw Object.assign(new Error(code), { code })
          },
        }
        const store = createOpenTargetStoreForPath(filePath, failing)

        await expect(store.read()).rejects.toMatchObject({ code })

        // Nothing was moved aside or rewritten by the failed read.
        expect(await readdir(directory)).toEqual(['open-targets.json'])
        expect(JSON.parse(await readFile(filePath, 'utf8')).targets).toEqual([sample])
      },
    )

    it('reads again after a failed read', async () => {
      await writeFile(filePath, JSON.stringify({ version: 1, targets: [sample] }), 'utf8')
      let failures = 1
      const flaky: OpenTargetStoreFs = {
        ...realFs,
        readFile: async (path, encoding) => {
          if (failures > 0) {
            failures -= 1
            throw Object.assign(new Error('busy'), { code: 'EBUSY' })
          }
          return await readFile(path, encoding)
        },
      }
      const store = createOpenTargetStoreForPath(filePath, flaky)

      await expect(store.read()).rejects.toThrow('busy')
      expect((await store.read()).targets).toEqual([sample])
    })
  })

  describe('atomic replacement and ordering', () => {
    const realFs: OpenTargetStoreFs = { readFile, writeFile, rename, rm, mkdir }

    it('keeps the old file whole when the new content cannot be written', async () => {
      const store = createOpenTargetStoreForPath(filePath)
      await store.write([sample])

      const crashing: OpenTargetStoreFs = {
        ...realFs,
        writeFile: async (path, data, encoding) => {
          await writeFile(path, data.slice(0, 10), encoding)
          throw new Error('disk full')
        },
      }
      const failing = createOpenTargetStoreForPath(filePath, crashing)

      await expect(failing.write([{ ...sample, id: 'new' }])).rejects.toThrow('disk full')

      expect(JSON.parse(await readFile(filePath, 'utf8')).targets).toEqual([sample])
      expect(await readdir(directory)).toEqual(['open-targets.json'])
    })

    it('writes to a temporary file first and only then renames it over the target', async () => {
      const operations: string[] = []
      const recording: OpenTargetStoreFs = {
        ...realFs,
        writeFile: async (path, data, encoding) => {
          operations.push(`write ${path === filePath ? 'target' : 'temp'}`)
          await writeFile(path, data, encoding)
        },
        rename: async (from, to) => {
          operations.push(
            `rename ${from === filePath ? 'target' : 'temp'} -> ${to === filePath ? 'target' : 'other'}`,
          )
          await rename(from, to)
        },
      }
      const store = createOpenTargetStoreForPath(filePath, recording)

      await store.write([sample])

      expect(operations).toEqual(['write temp', 'rename temp -> target'])
    })

    it('runs writes in the order they were asked for, even when the first one is slow', async () => {
      let releaseFirst: () => void = () => undefined
      const firstDone = new Promise<void>(resolve => (releaseFirst = resolve))
      let writes = 0
      const slowFirst: OpenTargetStoreFs = {
        ...realFs,
        writeFile: async (path, data, encoding) => {
          writes += 1
          if (writes === 1) {
            await firstDone
          }
          await writeFile(path, data, encoding)
        },
      }
      const store = createOpenTargetStoreForPath(filePath, slowFirst)

      const first = store.write([{ ...sample, id: 'first' }])
      const second = store.write([{ ...sample, id: 'second' }])
      releaseFirst()
      await Promise.all([first, second])

      expect((await store.read()).targets.map(target => target.id)).toEqual(['second'])
    })

    it('does not let a read of a corrupt file move a good file aside that a write just put in place', async () => {
      await writeFile(filePath, '{ not json', 'utf8')
      let releaseRead: () => void = () => undefined
      const readGate = new Promise<void>(resolve => (releaseRead = resolve))
      const slowRead: OpenTargetStoreFs = {
        ...realFs,
        readFile: async (path, encoding) => {
          const content = await readFile(path, encoding)
          await readGate
          return content
        },
      }
      const store = createOpenTargetStoreForPath(filePath, slowRead)

      const read = store.read()
      const write = store.write([sample])
      // Without a shared queue the write would finish while the read is still held; with it, the
      // write waits behind the read, so only wait for it for a moment.
      await Promise.race([write, new Promise(resolve => setTimeout(resolve, 100))])
      releaseRead()
      await Promise.all([read, write])

      expect(JSON.parse(await readFile(filePath, 'utf8')).targets).toEqual([sample])
      expect((await store.read()).targets).toEqual([sample])
    })
  })
})
