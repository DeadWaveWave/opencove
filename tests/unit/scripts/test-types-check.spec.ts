// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import ts from 'typescript6'
import { afterEach, describe, expect, it } from 'vitest'
import { runTestTypesCheck } from '../../../scripts/check-test-types.mjs'
import { listRepositoryFiles } from '../../../scripts/lib/repo-files.mjs'
import { RATCHET_FILE, TEST_TYPES_RULE } from '../../../scripts/lib/test-types.mjs'
import {
  baselineJson,
  createClonedRepository,
  removeFixtureDirectories,
} from './ratchetRepoFixture'
import { removeTemporaryRepositories } from './repoFixture'

afterEach(() => {
  removeTemporaryRepositories()
  removeFixtureDirectories()
})

const OLD = 'tests/unit/old.spec.ts'
const NEW = 'src/contexts/task/domain/new.spec.ts'
const typeError = (file: string, line: number) =>
  `${file}(${line},7): error TS2741: Property 'id' is missing in type '{}'.`

/** Runs the check in a repository whose baseline knows one error in OLD. */
function check(
  lines: string[],
  { status = lines.length > 0 ? 2 : 0, listed = [OLD, NEW], ...options } = {} as {
    status?: number | null
    listed?: string[]
    updateRatchet?: boolean
  },
) {
  const { repo } = createClonedRepository({
    [RATCHET_FILE]: baselineJson({ [TEST_TYPES_RULE]: { [OLD]: 1 } }),
  })
  const written: string[] = []
  const stream = { write: (text: string) => written.push(text) > 0 }
  const output = [...lines, ...listed.map(file => `${repo}/${file}`)].join('\n')
  const code = runTestTypesCheck({
    root: repo,
    compile: () => ({ output, status }),
    stdout: stream,
    stderr: stream,
    ...options,
  })
  const baseline = JSON.parse(readFileSync(join(repo, RATCHET_FILE), 'utf8'))
  return { code, text: written.join(''), baseline: baseline[TEST_TYPES_RULE] }
}

describe('type check of the tests', () => {
  it('passes when only the known errors are left, and says how many there are', () => {
    const { code, text } = check([typeError(OLD, 3)])
    expect(text).toContain('checked 2 test files: 1 without a type error, 1 with 1 known ones')
    expect(code).toBe(0)
  })

  // The compiler checks files in parallel, and whether it reaches this limit depends on which files
  // share a checker: the same source reports it in one run and not in the next.
  it('ignores the depth limit of the compiler in a test, which is not a fact about its types', () => {
    const depth = `${NEW}(4,2): error TS2589: Type instantiation is excessively deep.`
    expect(check([typeError(OLD, 3), depth]).code).toBe(0)
    expect(check([depth.replace(NEW, 'src/app/main/index.ts')]).code).toBe(1)
  })

  it('names the place of an error in a file that had none', () => {
    const { code, text } = check([typeError(OLD, 3), typeError(NEW, 12)])
    expect(code).toBe(1)
    expect(text).toContain(`${NEW}:12 TS2741 Property 'id' is missing`)
    expect(text).not.toContain(`${OLD}:3`)
  })

  it('fails when a file with known errors gets another one', () => {
    const { code, text } = check([typeError(OLD, 3), typeError(OLD, 9)])
    expect(code).toBe(1)
    expect(text).toContain('1 -> 2 type errors. 1 of them were there before.')
    expect(text).toContain(`${OLD}:9`)
  })

  it('asks to lock in an improvement', () => {
    const { code, text } = check([])
    expect(code).toBe(1)
    expect(text).toContain('1 -> 0 type errors. Lock the improvement in with')
  })

  it.each([
    ['in production code', "src/app/main/index.ts(5,1): error TS2304: Cannot find name 'x'."],
    ['in the project settings', "error TS5023: Unknown compiler option 'strcit'."],
  ])('never records an error %s', (_place, line) => {
    for (const updateRatchet of [false, true]) {
      const { code, text, baseline } = check([typeError(OLD, 3), line], { updateRatchet })
      expect(code).toBe(1)
      expect(text).toContain('1 error(s) outside the test files')
      expect(baseline).toEqual({ [OLD]: 1 })
    }
  })

  it('does not pass when the compiler read no test or failed without naming an error', () => {
    expect(check([typeError(OLD, 3)], { listed: ['src/app/main/index.ts'] }).code).toBe(1)
    expect(check([], { status: 1 }).code).toBe(1)
  })

  it('updates the baseline downwards only', () => {
    const lower = check([], { updateRatchet: true })
    expect(lower.code).toBe(0)
    expect(lower.baseline).toEqual({})

    const higher = check([typeError(OLD, 3), typeError(NEW, 12)], { updateRatchet: true })
    expect(higher.code).toBe(1)
    expect(higher.text).toContain('Refusing to raise the baseline.')
    expect(higher.baseline).toEqual({ [OLD]: 1 })
  })

  it('reads every test of the repository, the type tests included', () => {
    const root = resolve(import.meta.dirname, '../../..')
    const { config } = ts.readConfigFile(join(root, 'tests/tsconfig.json'), ts.sys.readFile)
    const project = ts.parseJsonConfigFileContent(config, ts.sys, join(root, 'tests'))
    const included = new Set(project.fileNames)
    const tests = listRepositoryFiles(root)
      .filter(file => /^tests\/.*\.tsx?$|\.spec\.tsx?$/.test(file))
      .filter(file => existsSync(join(root, file)))
    expect(tests.length).toBeGreaterThan(0)
    expect(tests.filter(file => !included.has(`${root.replaceAll('\\', '/')}/${file}`))).toEqual([])
  })
})
