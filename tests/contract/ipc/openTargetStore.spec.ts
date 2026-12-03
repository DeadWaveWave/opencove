import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createOpenTargetStoreForPath } from '../../../src/contexts/workspace/infrastructure/openers/OpenTargetStore'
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

  it('sets a corrupt file aside, starts empty and says so once', async () => {
    await writeFile(filePath, '{ not json', 'utf8')
    const store = createOpenTargetStoreForPath(filePath)

    expect(await store.read()).toEqual({ targets: [], recoveredFromCorruption: true })

    const files = (await readdir(directory)).sort()
    expect(files).toHaveLength(1)
    expect(files[0]).toMatch(/^open-targets\.json\.corrupt-\d+$/)
    expect(await readFile(join(directory, files[0]), 'utf8')).toBe('{ not json')

    expect(await store.read()).toEqual({ targets: [], recoveredFromCorruption: false })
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
})
