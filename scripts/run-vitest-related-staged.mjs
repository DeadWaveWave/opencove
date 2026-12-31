#!/usr/bin/env node
import './lib/isolateHostEnvironment.mjs'

import { existsSync, readdirSync, realpathSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { resolveFileReadDependentTests } from './lib/file-read-dependents.mjs'
import { resolvePnpmCommand } from './lib/pnpm-command.mjs'
import { isExcludedRepositoryPath } from './lib/repo-files.mjs'

const PNPM_COMMAND = resolvePnpmCommand()
const WINDOWS_UNSUPPORTED_TEST_GLOBS = [
  'tests/contract/ipc/ipcApprovedWorkspaceGuard.spec.ts',
  'tests/integration/recovery/agentResolveResumeSession.ipc.spec.ts',
  'tests/integration/recovery/agentSessionLocator.polling.spec.ts',
  'tests/unit/contexts/agentCliInvocation.spec.ts',
  'tests/unit/contexts/agentModelService.spec.ts',
  'tests/unit/contexts/agentSessionLocator.codex.spec.ts',
  'tests/unit/contexts/agentSessionLocator.opencode.spec.ts',
  'tests/unit/contexts/agentSessionLocator.spec.ts',
  'tests/unit/contexts/gitWorktreeService.spec.ts',
  'tests/unit/contexts/sessionFileResolver.spec.ts',
]
const TEST_RELATED_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.mts',
  '.cts',
  '.css',
])

// `--no-renames`: a move is a deletion and an addition, so the area a file left is selected too.
function resolveFilesFromStaged(diffFilter) {
  const result = spawnSync(
    'git',
    ['diff', '--cached', '--name-only', '--no-renames', `--diff-filter=${diffFilter}`],
    { encoding: 'utf8' },
  )

  if (result.status !== 0) {
    if (result.stderr) {
      process.stderr.write(result.stderr)
    } else {
      process.stderr.write('Failed to list staged files.\n')
    }

    process.exit(1)
  }

  return result.stdout
    .split(/\r\n|\r|\n/)
    .map(line => line.trim())
    .filter(line => line.length > 0)
}

function shouldCheck(filePath) {
  if (isExcludedRepositoryPath(filePath)) {
    return false
  }

  const dotIndex = filePath.lastIndexOf('.')
  if (dotIndex === -1) {
    return false
  }

  const extension = filePath.slice(dotIndex).toLowerCase()
  return TEST_RELATED_EXTENSIONS.has(extension)
}

const hasExplicitTargets = process.argv.length > 2
const targetFiles = hasExplicitTargets ? process.argv.slice(2) : resolveFilesFromStaged('ACM')
// `vitest related` cannot take a deleted path, but a guard that lists the tree notices it is gone.
const deletedFiles = hasExplicitTargets ? [] : resolveFilesFromStaged('D')
const changedFiles = [...targetFiles, ...deletedFiles]
const fileReadDependents = resolveFileReadDependentTests(changedFiles)
const files = [...new Set([...targetFiles.filter(shouldCheck), ...fileReadDependents])]
// The harness has a Vitest project of its own, which the root configuration does not run.
const harnessChanged = changedFiles.some(
  file => file.startsWith('harness/architecture/') && !file.endsWith('.md'),
)

if (changedFiles.length === 0) {
  process.stderr.write(
    '[gate:vitest-related] WARNING: no staged files matched — this gate checked NOTHING and is not a pass.\n' +
      'Stage your changes first (git add -A) and confirm: git diff --cached --name-only\n',
  )
  process.exit(process.env.OPENCOVE_REQUIRE_STAGED === '1' ? 1 : 0)
}

if (harnessChanged) {
  const harness = spawnSync(PNPM_COMMAND, ['arch:test'], {
    shell: process.platform === 'win32',
    stdio: 'inherit',
  })
  if (harness.status !== 0) {
    process.exit(harness.status ?? 1)
  }
}

if (files.length === 0) {
  if (!hasExplicitTargets && !harnessChanged) {
    process.stdout.write(
      `[gate:vitest-related] SKIPPED: no spec depends on the ${changedFiles.length} staged file(s). No spec ran.\n`,
    )
  }
  process.exit(0)
}

// The source-tree guards are CPU-bound, and this gate shares the machine with whatever else runs on
// it: Vitest's 5 s limit would measure that load. CI keeps the 5 s limit on its own runners.
const VITEST_ARGS = ['related', '--run', '--passWithNoTests', '--testTimeout=30000']
const args = ['exec', 'vitest', ...VITEST_ARGS]

if (process.platform === 'win32') {
  for (const excludedGlob of WINDOWS_UNSUPPORTED_TEST_GLOBS) {
    args.push('--exclude', excludedGlob)
  }
}

args.push(...files)

function normalizeWindowsPath(value) {
  return value.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
}

function resolveWindowsSubstDriveForCwd() {
  if (process.platform !== 'win32') {
    return null
  }

  const substResult = spawnSync('subst', { encoding: 'utf8', shell: true })
  if (substResult.status !== 0) {
    return null
  }

  const cwdRealpath = normalizeWindowsPath(realpathSync.native(process.cwd()))
  const lines = substResult.stdout.split(/\r\n|\r|\n/)
  for (const rawLine of lines) {
    const line = rawLine.trim()
    const match = line.match(/^([A-Z]:)\\: => (.+)$/i)
    if (!match) {
      continue
    }

    const driveRoot = `${match[1]}\\`
    const target = normalizeWindowsPath(match[2])
    if (target === cwdRealpath) {
      return driveRoot
    }
  }

  return null
}

function resolveWindowsVitestInvocation() {
  const driveRoot = resolveWindowsSubstDriveForCwd()
  if (!driveRoot) {
    return null
  }

  const pnpmRoot = path.join(driveRoot, 'node_modules', '.pnpm')
  if (!existsSync(pnpmRoot)) {
    return null
  }

  const vitestPackageDir = readdirSync(pnpmRoot, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name.startsWith('vitest@'))
    .map(entry => path.join(pnpmRoot, entry.name, 'node_modules', 'vitest'))
    .find(candidate => existsSync(path.join(candidate, 'vitest.mjs')))

  if (!vitestPackageDir) {
    return null
  }

  return {
    command: process.execPath,
    args: [
      path.join(vitestPackageDir, 'vitest.mjs'),
      ...VITEST_ARGS,
      '--config',
      path.join(driveRoot, 'vitest.config.ts'),
      ...WINDOWS_UNSUPPORTED_TEST_GLOBS.flatMap(excludedGlob => ['--exclude', excludedGlob]),
      ...files,
    ],
  }
}

const windowsVitestInvocation = resolveWindowsVitestInvocation()
const result = spawnSync(
  windowsVitestInvocation?.command ?? PNPM_COMMAND,
  windowsVitestInvocation?.args ?? args,
  {
    encoding: 'utf8',
    shell: process.platform === 'win32',
    stdio: 'inherit',
  },
)

process.exit(result.status ?? 1)
