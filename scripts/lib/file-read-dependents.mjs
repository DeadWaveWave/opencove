// Tests that depend on a file without importing it, so `vitest related` cannot see them. Shared by
// the staged test runner and `pnpm impact`. Three things select such a test:
//
// - It writes the path of the file, or of a directory above it, in a string (written-paths.mjs).
// - It scans the source tree and is named `*.guard.spec.ts`: that name selects it for any change
//   under `src/`.
// - It scans something that one word names (`docs`, `scripts`) and is registered below.
//   `tests/unit/scripts/file-read-dependents.spec.ts` fails when such a spec is not.
import { listRepositoryFiles } from './repo-files.mjs'
import { createWrittenPathIndex } from './written-paths.mjs'

export const FILE_READ_DEPENDENTS = [
  {
    // They follow every stylesheet under `src/`.
    matches: /^src\/.*\.css$/,
    tests: [
      'tests/unit/terminalNode/terminalNodeFrame.noticeStack.spec.tsx',
      'tests/unit/terminalNode/terminalNodeStyles.spec.ts',
    ],
  },
  {
    matches: /^changelog\.d\//,
    tests: [
      'tests/unit/app/cliDocCommandNames.spec.ts',
      'tests/unit/scripts/changelog-fragments.spec.ts',
    ],
  },
  {
    // It checks how every script, workflow and document calls pnpm.
    matches: /^(?:\.github|harness|scripts|tests\/support)\/|\.md$/,
    tests: ['tests/unit/scripts/pnpm-toolchain.spec.ts'],
  },
  {
    // It looks up the names in the documents that scripts/lib/impact/read-first.mjs lists.
    matches: /^docs\/.*\.md$/,
    tests: ['tests/unit/scripts/readFirstNames.guard.spec.ts'],
  },
  {
    // Every spec must have a runner and types, and an entry here if it lists a top-level directory.
    matches: /\.spec\.tsx?$/,
    tests: [
      'tests/unit/scripts/ci-web-suites.spec.ts',
      'tests/unit/scripts/file-read-dependents.spec.ts',
      'tests/unit/scripts/test-types-check.spec.ts',
    ],
  },
  {
    matches: /\.windows\.spec\.ts$/,
    tests: ['tests/unit/scripts/windowsSpecCleanup.spec.ts'],
  },
]

// The specs Vitest runs, as `include` and `exclude` in vitest.config.ts have them. Playwright suites
// do not follow `vitest related`; the E2E groups cover them.
export function isRelatedTestPath(file) {
  return (
    /^(?:src|tests\/(?:unit|contract|integration))\/.*\.(?:spec|test)\.tsx?$/.test(file) &&
    !file.startsWith('tests/contract/worker-cli/')
  )
}

const isGuardSpec = file => isRelatedTestPath(file) && file.includes('.guard.spec.')

// Specs, and the helpers they import: a helper stands for all of its importers.
const isReader = file =>
  isRelatedTestPath(file) ||
  (/^tests\/(?:unit|contract|integration|support|helpers)\//.test(file) &&
    !file.startsWith('tests/contract/worker-cli/'))
// Scripts, the architecture harness and the configurations in the root.
const isCarrier = file => /^(?:scripts\/|harness\/|[^/]+$)/.test(file)

const SNAPSHOT = /__snapshots__\/([^/]+)\.snap$/

/**
 * Reads the repository once and returns `(files) => tests`: the specs that depend on `files` without
 * importing them. A test helper among them stands for every spec that imports it; `vitest related`
 * finds those.
 */
export function createFileReadDependentResolver(root) {
  const repositoryFiles = listRepositoryFiles(root)
  const existing = new Set(repositoryFiles)
  const guards = repositoryFiles.filter(isGuardSpec)
  const testsThatWrite = createWrittenPathIndex(root, repositoryFiles, { isReader, isCarrier })

  return files => {
    const registered = FILE_READ_DEPENDENTS.filter(({ matches }) =>
      files.some(file => matches.test(file)),
    ).flatMap(({ tests }) => tests)
    const snapshotOwners = files
      .filter(file => SNAPSHOT.test(file))
      .map(file => file.replace(SNAPSHOT, '$1'))
    return [
      ...new Set([
        ...(files.some(file => file.startsWith('src/')) ? guards : []),
        ...[...registered, ...snapshotOwners].filter(file => existing.has(file)),
        ...testsThatWrite(files),
      ]),
    ]
  }
}

export function resolveFileReadDependentTests(files, root = process.cwd()) {
  return createFileReadDependentResolver(root)(files)
}
