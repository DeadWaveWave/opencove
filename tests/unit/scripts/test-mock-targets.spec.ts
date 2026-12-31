import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runTestGatesCheck } from '../../../scripts/check-test-gates.mjs'
import {
  brokenMockTargets,
  mockTargetPath,
  SOURCE_ALIASES,
} from '../../../scripts/lib/test-mock-targets.mjs'
import { commitAll, createClonedRepository, removeFixtureDirectories } from './ratchetRepoFixture'
import { removeTemporaryRepositories, writeRepositoryFile } from './repoFixture'

const SPEC = 'tests/unit/app/foo.spec.ts'
const existing = new Set([
  'src/app/main/runtime.ts',
  'src/app/renderer/App.tsx',
  'src/contexts/task/index.ts',
  'src/shared/data.json',
  'tests/unit/app/foo.helpers.ts',
])
const broken = (source: string, path = SPEC) =>
  brokenMockTargets(path, source, file => existing.has(file)).map(({ line, target }) => ({
    line,
    target,
  }))

describe('mock-target', () => {
  it('finds a mock whose file is gone, in every form that Vitest accepts', () => {
    const source = [
      "vi.mock('../../../src/app/main/gone', () => ({}))",
      "  vi.doMock('@contexts/task/gone', factory)",
      "vi.unmock('./gone.helpers')",
      'jest.doUnmock(`@shared/gone`)',
      "vi.mock(\n  '../../../src/app/main/gone2',\n  async () => ({}),\n)",
      "vi.mock(import('@app/gone'), () => ({}))",
    ].join('\n')
    expect(broken(source)).toEqual([
      { line: 1, target: 'src/app/main/gone' },
      { line: 2, target: 'src/contexts/task/gone' },
      { line: 3, target: 'tests/unit/app/gone.helpers' },
      { line: 4, target: 'src/shared/gone' },
      { line: 5, target: 'src/app/main/gone2' },
      { line: 9, target: 'src/app/gone' },
    ])
  })

  // One mock in each source: a file is parsed as soon as one of its mocks looks broken.
  it.each([
    "vi.mock<typeof import('./gone.helpers')>('./gone.helpers', factory)",
    "vi.mock(/* moved */ './gone.helpers')",
    "vi.mock(\n  // moved\n  './gone.helpers',\n)",
  ])('finds the only mock of a file, written as %j', source => {
    expect(broken(source)).toEqual([{ line: 1, target: 'tests/unit/app/gone.helpers' }])
  })

  it.each([
    "vi.mock('../../../src/app/main/runtime')",
    "vi.mock('../../../src/app/main/runtime.ts')",
    "vi.mock('../../../src/app/main/runtime.js')",
    "vi.mock('@app/renderer/App')",
    "vi.mock('@contexts/task')",
    "vi.mock('@shared/data.json?raw')",
    "vi.mock('./foo.helpers')",
  ])('accepts %s', source => {
    expect(broken(source)).toEqual([])
  })

  it('leaves packages, comments, strings and other mocks alone', () => {
    const source = [
      "vi.mock('electron')",
      "vi.mock('@xterm/xterm')",
      "// vi.mock('./gone')",
      'const text = "vi.mock(\'./gone\')"',
      "server.mock('./gone')",
      "vi.mocked('./gone')",
    ].join('\n')
    expect(broken(source)).toEqual([])
  })

  it('refuses a computed path: nothing can tell whether its file exists', () => {
    expect(
      broken('vi.doMock(`../../../src/${path}`, factory)\nvi.mock(MODULE)\nvi.mock(`./a` + b)'),
    ).toEqual([
      { line: 1, target: null },
      { line: 2, target: null },
      { line: 3, target: null },
    ])
  })

  it('knows the source aliases of the Vitest configuration', () => {
    const config = readFileSync(resolve(import.meta.dirname, '../../../vitest.config.ts'), 'utf8')
    const configured = [...config.matchAll(/'(@\w*)': '\/(src[^']*)'/g)].map(([, a, b]) => [a, b])
    expect(configured.length).toBeGreaterThan(3)
    expect(Object.fromEntries(configured)).toEqual(SOURCE_ALIASES)
    expect(mockTargetPath(SPEC, '@/app/main/runtime')).toBe('src/app/main/runtime')
  })
})

describe('check-test-gates: mock-target', () => {
  afterEach(() => {
    removeTemporaryRepositories()
    removeFixtureDirectories()
  })

  it('passes while the mocked file exists and fails, with file, line and rule, once it moved', () => {
    const mock = "vi.mock('../../src/shared/clock', () => ({}))\n"
    const { repo } = createClonedRepository({
      'scripts/test-gates-ratchet.json': '{\n  "unconditional-skip": {}\n}\n',
      'src/shared/clock.ts': 'export {}\n',
      'tests/unit/foo.spec.ts': mock,
    })
    const run = () => {
      let stderr = ''
      const code = runTestGatesCheck({
        repoRoot: repo,
        stderr: { write: (text: string) => (stderr += text) } as never,
      })
      return { code, stderr }
    }
    expect(run()).toEqual({ code: 0, stderr: '' })

    writeRepositoryFile(repo, 'tests/unit/foo.spec.ts', mock.replace('clock', 'Clock'))
    expect(run().stderr).toContain('tests/unit/foo.spec.ts:1 [mock-target]')
    commitAll(repo, 'case')
    expect(run().code).toBe(1)
  })
})
