// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, relative, resolve, sep } from 'node:path'
import { compileFunction } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { isRelatedTestPath } from '../../../scripts/lib/file-read-dependents.mjs'
import { listRepositoryFiles } from '../../../scripts/lib/repo-files.mjs'
import { recordDomReads } from '../../support/unchosenDomRead'

const root = resolve(__dirname, '../../..')

/** What Vitest itself selects, as `[file, project]`. */
function select(...args: string[]): Array<[string, string]> {
  const directory = mkdtempSync(join(tmpdir(), 'opencove-vitest-list-'))
  try {
    const output = join(directory, 'files.json')
    execFileSync(
      process.execPath,
      ['node_modules/vitest/vitest.mjs', 'list', '--filesOnly', `--json=${output}`, ...args],
      { cwd: root, stdio: 'pipe' },
    )
    const listed = JSON.parse(readFileSync(output, 'utf8')) as Array<{
      file: string
      projectName: string
    }>
    return listed
      .map(({ file, projectName }): [string, string] => [
        relative(root, file).split(sep).join('/'),
        projectName,
      ])
      .sort(([left], [right]) => (left < right ? -1 : 1))
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

describe('Vitest projects', () => {
  it('run every spec once: `.ts` without a DOM, `.tsx` with one', () => {
    const specs = listRepositoryFiles(root)
      .filter((file: string) => isRelatedTestPath(file))
      .sort()
    expect(specs.length).toBeGreaterThan(2000)
    expect(select()).toEqual(
      specs.map((file: string) => [file, file.endsWith('.tsx') ? 'dom' : 'node']),
    )
  }, 60_000)

  it('honour --exclude, which Vitest applies to the root config only', () => {
    const excluded = 'tests/integration/terminal/windowsNativeArguments.windows.spec.ts'
    const all = select('.windows.spec.')
    expect(all.map(([file]) => file)).toContain(excluded)
    expect(select('.windows.spec.', '--exclude', excluded)).toEqual(
      all.filter(([file]) => file !== excluded),
    )
  }, 60_000)
})

describe('a spec that has not chosen an environment', () => {
  const readFrom = (filename: string, target: object): unknown =>
    compileFunction('return typeof target.window', ['target'], { filename })(target)

  it('fails when it asked for a DOM, although its tests pass', () => {
    const directory = mkdtempSync(join(tmpdir(), 'opencove-vitest-setup-'))
    try {
      const setupFiles = [join(root, 'tests/support/vitest.setup.ts')]
      const config = JSON.stringify({ test: { globals: true, setupFiles } })
      const spec = "it('passes', () => expect(typeof window).toBe('undefined'))\n"
      writeFileSync(join(directory, 'vitest.config.mjs'), `export default ${config}\n`)
      writeFileSync(join(directory, 'unchosen.spec.ts'), spec)
      writeFileSync(join(directory, 'chosen.spec.ts'), `// @vitest-environment node\n${spec}`)
      const output = join(directory, 'results.json')
      const vitest = join(root, 'node_modules/vitest/vitest.mjs')
      const run = ['run', '--root', directory, '--reporter=json', `--outputFile=${output}`]
      expect(spawnSync(process.execPath, [vitest, ...run], { cwd: directory }).status).toBe(1)

      const { testResults } = JSON.parse(readFileSync(output, 'utf8')) as {
        testResults: Array<{ name: string; status: string; assertionResults: unknown[] }>
      }
      const passed = [expect.objectContaining({ status: 'passed' })]
      expect(
        testResults
          .map(result => [basename(result.name), result.status, result.assertionResults])
          .sort(([left], [right]) => (String(left) < String(right) ? -1 : 1)),
      ).toEqual([
        ['chosen.spec.ts', 'passed', passed],
        ['unchosen.spec.ts', 'failed', passed],
      ])
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }, 60_000)

  it('is told which repository code asked for a DOM, and still sees none', () => {
    const target = {}
    const reads = recordDomReads(target)
    expect(readFrom('/repo/src/storage.ts', target)).toBe('undefined')
    expect([...reads]).toEqual([expect.stringMatching(/^window .*\/repo\/src\/storage\.ts/)])
  })

  it('is not blamed for a library that looks for a DOM when it loads', () => {
    const target = {}
    const reads = recordDomReads(target)
    readFrom('/repo/node_modules/@xterm/xterm/lib/xterm.js', target)
    expect(reads.size).toBe(0)
  })

  it('is told about a global Node has as well, and still gets it', () => {
    const own = { platform: 'node' }
    const target: { navigator: unknown } = { navigator: own }
    const reads = recordDomReads(target)
    expect(target.navigator).toBe(own)
    expect([...reads]).toEqual([expect.stringMatching(/^navigator .*vitest-projects\.spec\.ts/)])
  })

  it('may install its own global', () => {
    const target: { window?: unknown } = {}
    const reads = recordDomReads(target)
    target.window = { id: 1 }
    expect(target).toEqual({ window: { id: 1 } })
    expect(reads.size).toBe(0)
  })
})
