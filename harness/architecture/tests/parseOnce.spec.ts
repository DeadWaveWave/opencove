import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { runArchitectureAudit } from '../lib/architecture-rules.mjs'
import { parseSourceFile } from '../lib/source-file.mjs'
import { VARIANT_SOURCE_FILES } from './variantFixtureSupport'

vi.mock('../lib/source-file.mjs', async importOriginal => {
  const original = await importOriginal<typeof import('../lib/source-file.mjs')>()
  return { parseSourceFile: vi.fn(original.parseSourceFile) }
})

const libDirectory = resolve(import.meta.dirname, '../lib')

// Parsing is the main cost of `pnpm arch:check`: a rule that parses for itself adds a pass over
// every file of the repository.
describe('source parsing of an architecture audit', () => {
  it('parses a file once for all the rules that read it', async () => {
    const root = await mkdtemp(join(tmpdir(), 'opencove-architecture-parse-'))
    const files = {
      ...VARIANT_SOURCE_FILES,
      'src/contexts/workspace/index.ts': "export { run } from './presentation/renderer/View'\n",
      // Concerns every rule that walks a tree: imports, bridge, transactions, variants, code text.
      'src/contexts/workspace/presentation/renderer/View.ts':
        "import { a } from './model'\nexport const run = (kind: string) => kind === 'agent' && a\n",
      'src/contexts/workspace/presentation/renderer/model.ts': 'export const a = 1\n',
    }
    try {
      await Promise.all(
        Object.entries(files).map(async ([path, source]) => {
          await mkdir(dirname(join(root, path)), { recursive: true })
          await writeFile(join(root, path), source)
        }),
      )
      const report = await runArchitectureAudit({ root })

      // `loadVariantSets` reads its own sources by their relative path, before the files.
      const parsed = vi
        .mocked(parseSourceFile)
        .mock.calls.map(([path]) => path)
        .filter(path => path.startsWith(root))
      expect(parsed).toHaveLength(report.filesAnalyzed)
      expect(new Set(parsed).size).toBe(report.filesAnalyzed)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('has one module that creates a syntax tree', async () => {
    const modules = await readdir(libDirectory)
    const sources = await Promise.all(
      modules.map(async name => ({
        name,
        source: await readFile(join(libDirectory, name), 'utf8'),
      })),
    )
    expect(
      sources.filter(({ source }) => /\bcreateSourceFile\b/.test(source)).map(({ name }) => name),
    ).toEqual(['source-file.mjs'])
  })
})
