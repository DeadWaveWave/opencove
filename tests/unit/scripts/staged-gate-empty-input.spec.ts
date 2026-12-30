import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const repositoryRoot = resolve(import.meta.dirname, '../../..')
const temporaryRepositories: string[] = []

const VITEST_RELATED =
  '[fake-pnpm] exec vitest related --run --passWithNoTests --testTimeout=30000 '

const gates = [
  {
    name: 'format',
    script: 'check-format-staged.mjs',
    fixture: { file: 'sample.json', content: '{}\n' },
    expectedStdout: '',
  },
  {
    name: 'secrets',
    script: 'check-secrets-staged.mjs',
    fixture: { file: 'sample.txt', content: 'safe fixture\n' },
    expectedStdout: '[fake-pnpm] exec secretlint --stdinFileName sample.txt\n',
  },
  {
    name: 'vitest-related',
    script: 'run-vitest-related-staged.mjs',
    fixture: { file: 'sample.ts', content: 'export const value = 1\n' },
    expectedStdout: `${VITEST_RELATED}sample.ts\n`,
  },
] as const

function runGit(args: string[], cwd: string): void {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0) {
    throw new Error(result.stderr || `git ${args.join(' ')} failed`)
  }
}

function createRepository(): { path: string; env: NodeJS.ProcessEnv } {
  const path = mkdtempSync(join(tmpdir(), 'opencove-staged-gate-'))
  temporaryRepositories.push(path)
  runGit(['init'], path)

  const binPath = join(path, 'bin')
  mkdirSync(binPath)
  const executableName = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
  const executablePath = join(binPath, executableName)
  const executable =
    process.platform === 'win32'
      ? '@echo off\r\necho [fake-pnpm] %*\r\n'
      : '#!/bin/sh\necho "[fake-pnpm] $*"\n'
  writeFileSync(executablePath, executable)
  if (process.platform !== 'win32') {
    chmodSync(executablePath, 0o755)
  }

  return {
    path,
    env: {
      ...process.env,
      PATH: `${binPath}${delimiter}${process.env.PATH ?? ''}`,
    },
  }
}

function warningFor(gateName: string): string {
  return (
    `[gate:${gateName}] WARNING: no staged files matched — this gate checked NOTHING and is not a pass.\n` +
    'Stage your changes first (git add -A) and confirm: git diff --cached --name-only\n'
  )
}

afterEach(() => {
  for (const repoPath of temporaryRepositories.splice(0)) {
    rmSync(repoPath, { recursive: true, force: true })
  }
})

describe.each(gates)('$name staged gate', gate => {
  function run(args: string[] = [], strict = false) {
    const repository = createRepository()
    const result = spawnSync(
      process.execPath,
      [join(repositoryRoot, 'scripts', gate.script), ...args],
      {
        cwd: repository.path,
        encoding: 'utf8',
        env: {
          ...repository.env,
          OPENCOVE_REQUIRE_STAGED: strict ? '1' : '0',
        },
      },
    )
    return { repository, result }
  }

  it('warns and exits zero by default when no staged files match', () => {
    const { result } = run()

    expect(result.status).toBe(0)
    expect(result.stderr).toBe(warningFor(gate.name))
  })

  it('warns and exits nonzero in strict mode when no staged files match', () => {
    const { result } = run([], true)

    expect(result.status).toBe(1)
    expect(result.stderr).toBe(warningFor(gate.name))
  })

  it('preserves the successful non-empty invocation output', () => {
    const repository = createRepository()
    writeFileSync(join(repository.path, gate.fixture.file), gate.fixture.content)
    runGit(['add', gate.fixture.file], repository.path)

    const result = spawnSync(
      process.execPath,
      [join(repositoryRoot, 'scripts', gate.script), gate.fixture.file],
      {
        cwd: repository.path,
        encoding: 'utf8',
        env: repository.env,
      },
    )

    expect(result.status).toBe(0)
    expect(result.stdout).toBe(gate.expectedStdout)
    expect(result.stderr).toBe('')
  })

  it('does not report an explicit unmatched target as an empty staged run', () => {
    const { result } = run(['asset.png'], true)

    expect(result.status).toBe(0)
    expect(result.stdout).toBe('')
    expect(result.stderr).toBe('')
  })
})

describe('vitest-related staged gate selection', () => {
  const guard = 'tests/unit/tree.guard.spec.ts'

  function relatedFilesAfter(change: (path: string) => void): string[] {
    const repository = createRepository()
    for (const file of ['src/shared/kept.ts', 'src/shared/removed.ts', guard]) {
      mkdirSync(dirname(join(repository.path, file)), { recursive: true })
      writeFileSync(join(repository.path, file), 'export {}\n')
    }
    runGit(['add', 'src', 'tests'], repository.path)
    const identity = ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com']
    runGit([...identity, 'commit', '-m', 'base'], repository.path)
    change(repository.path)
    runGit(['add', '-A', ':!bin'], repository.path)

    const result = spawnSync(
      process.execPath,
      [join(repositoryRoot, 'scripts/run-vitest-related-staged.mjs')],
      { cwd: repository.path, encoding: 'utf8', env: repository.env },
    )
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    expect(result.stdout.startsWith(VITEST_RELATED)).toBe(true)
    return result.stdout.slice(VITEST_RELATED.length).trim().split(' ')
  }

  it('runs the source-tree guards for a change under src/', () => {
    expect(
      relatedFilesAfter(path => writeFileSync(join(path, 'src/shared/kept.ts'), 'export {} //\n')),
    ).toEqual(['src/shared/kept.ts', guard])
  })

  it('runs them for a deletion, without handing Vitest the deleted path', () => {
    expect(relatedFilesAfter(path => rmSync(join(path, 'src/shared/removed.ts')))).toEqual([guard])
  })

  it('counts a move as a deletion of the old path', () => {
    const move = (path: string): void => {
      mkdirSync(join(path, 'scripts'))
      renameSync(join(path, 'src/shared/removed.ts'), join(path, 'scripts/moved.ts'))
    }
    expect(relatedFilesAfter(move)).toEqual(['scripts/moved.ts', guard])
  })

  it('takes a stylesheet, with the specs that read stylesheets', () => {
    const files = relatedFilesAfter(path => writeFileSync(join(path, 'src/shared/a.css'), 'a {}\n'))
    expect(files.slice(0, 2)).toEqual(['src/shared/a.css', guard])
    expect(files).toContain('tests/unit/terminalNode/terminalNodeStyles.spec.ts')
  })
})
