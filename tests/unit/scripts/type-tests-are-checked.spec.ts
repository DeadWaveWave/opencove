import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { listRepositoryFiles } from '../../../scripts/lib/repo-files.mjs'

const rootDir = resolve(import.meta.dirname, '../../..')
const readRepositoryFile = (path: string) => readFile(resolve(rootDir, path), 'utf8')

// Vitest strips types, so `@ts-expect-error` proves nothing until a compiler reads the file.
// Everything under src/ belongs to tsconfig.node.json or tsconfig.web.json; tests/ is opt-in.
describe('type tests under tests/', () => {
  it('are all listed in tsconfig.tests.json', async () => {
    const listed = JSON.parse(await readRepositoryFile('tsconfig.tests.json')).include as string[]
    const candidates = listRepositoryFiles(rootDir).filter(path => /^tests\/.*\.tsx?$/.test(path))
    const sources = await Promise.all(
      candidates.map(async path => ({ path, source: await readRepositoryFile(path) })),
    )
    const typeTests = sources
      .filter(({ source }) => /^\s*(?:\/\/|\/\*+)\s*@ts-expect-error\b/m.test(source))
      .map(({ path }) => path)

    expect(typeTests.length).toBeGreaterThan(0)
    expect(typeTests.filter(path => !listed.includes(path))).toEqual([])
  })

  it('are compiled by `pnpm check`', async () => {
    const pkg = JSON.parse(await readRepositoryFile('package.json'))

    expect(pkg.scripts.check).toBe(
      'tsc -b tsconfig.node.json tsconfig.web.json tsconfig.tests.json --noEmit',
    )
  })
})
