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

  it('does not take a commit that only deletes files for an empty one', () => {
    const repository = createRepository()
    writeFileSync(join(repository.path, gate.fixture.file), gate.fixture.content)
    runGit(['add', gate.fixture.file], repository.path)
    const identity = ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com']
    runGit([...identity, 'commit', '-m', 'base'], repository.path)
    runGit(['rm', gate.fixture.file], repository.path)

    const result = spawnSync(process.execPath, [join(repositoryRoot, 'scripts', gate.script)], {
      cwd: repository.path,
      encoding: 'utf8',
      env: { ...repository.env, OPENCOVE_REQUIRE_STAGED: '1' },
    })

    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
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

describe('secrets staged gate selection', () => {
  function scan(change: (path: string) => void, strict = false) {
    const repository = createRepository()
    change(repository.path)
    const result = spawnSync(
      process.execPath,
      [join(repositoryRoot, 'scripts/check-secrets-staged.mjs')],
      {
        cwd: repository.path,
        encoding: 'utf8',
        env: { ...repository.env, OPENCOVE_REQUIRE_STAGED: strict ? '1' : '0' },
      },
    )
    return { status: result.status, stdout: result.stdout, stderr: result.stderr }
  }

  const stage = (path: string, file: string, content: string): void => {
    mkdirSync(dirname(join(path, file)), { recursive: true })
    writeFileSync(join(path, file), content)
    runGit(['add', file], path)
  }

  it('takes a source folder whose name ends in `out`, which is no build output', () => {
    expect(scan(path => stage(path, 'src/layout/grid.ts', 'export {}\n'))).toEqual({
      status: 0,
      stdout: '[fake-pnpm] exec secretlint --stdinFileName src/layout/grid.ts\n',
      stderr: '',
    })
  })

  it('scans a staged file that is gone from the working tree: the commit still holds it', () => {
    const stageAndRemove = (path: string): void => {
      stage(path, 'notes.txt', 'Neutral text\n')
      rmSync(join(path, 'notes.txt'))
    }
    expect(scan(stageAndRemove).stdout).toBe(
      '[fake-pnpm] exec secretlint --stdinFileName notes.txt\n',
    )
  })

  it('does not take a commit of other formats for an empty one', () => {
    expect(scan(path => stage(path, 'src/a.css', 'a {}\n'), true)).toEqual({
      status: 0,
      stdout: '[gate:secrets] SKIPPED: this gate reads none of the 1 staged file(s).\n',
      stderr: '',
    })
  })
})

describe('vitest-related staged gate selection', () => {
  const guard = 'tests/unit/tree.guard.spec.ts'
  const stylesheetSpec = 'tests/unit/terminalNode/terminalNodeStyles.spec.ts'

  function runAfter(change: (path: string) => void, strict = false) {
    const repository = createRepository()
    for (const file of ['src/shared/kept.ts', 'src/shared/removed.ts', guard, stylesheetSpec]) {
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
      {
        cwd: repository.path,
        encoding: 'utf8',
        env: { ...repository.env, OPENCOVE_REQUIRE_STAGED: strict ? '1' : '0' },
      },
    )
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    return result.stdout
  }

  function relatedFilesAfter(change: (path: string) => void): string[] {
    const stdout = runAfter(change)
    expect(stdout.startsWith(VITEST_RELATED)).toBe(true)
    return stdout.slice(VITEST_RELATED.length).trim().split(' ')
  }

  const write = (file: string, content: string) => (path: string) => {
    mkdirSync(dirname(join(path, file)), { recursive: true })
    writeFileSync(join(path, file), content)
  }

  it('runs the source-tree guards for a change under src/', () => {
    expect(relatedFilesAfter(write('src/shared/kept.ts', 'export {} //\n'))).toEqual([
      'src/shared/kept.ts',
      guard,
    ])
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
    expect(relatedFilesAfter(write('src/shared/a.css', 'a {}\n'))).toEqual([
      'src/shared/a.css',
      guard,
      stylesheetSpec,
    ])
  })

  it('takes a source folder whose name ends in `out`, which is no build output', () => {
    expect(relatedFilesAfter(write('src/shared/layout/grid.ts', 'export {}\n'))).toContain(
      'src/shared/layout/grid.ts',
    )
  })

  // The recommended strict gate must reach the steps behind this one for a commit of prose only.
  it.each([false, true])('says that no spec depends on what is staged (strict: %s)', strict => {
    expect(runAfter(write('notes/guide.txt', 'Neutral text\n'), strict)).toBe(
      '[gate:vitest-related] SKIPPED: no spec depends on the 1 staged file(s). No spec ran.\n',
    )
  })

  it('runs the Vitest project of the architecture harness for a change to the harness', () => {
    const ARCH_TEST = '[fake-pnpm] arch:test\n'
    expect(runAfter(write('harness/architecture/rules.json', '{}\n'))).toBe(ARCH_TEST)
    const rule = 'harness/architecture/lib/rule.mjs'
    expect(runAfter(write(rule, 'export {}\n'))).toBe(`${ARCH_TEST}${VITEST_RELATED}${rule}\n`)
    expect(runAfter(write('harness/architecture/README.md', 'Neutral\n'))).toContain('SKIPPED')
  })
})
