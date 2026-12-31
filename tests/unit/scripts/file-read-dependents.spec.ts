// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createFileReadDependentResolver,
  FILE_READ_DEPENDENTS,
  isRelatedTestPath,
  resolveFileReadDependentTests,
} from '../../../scripts/lib/file-read-dependents.mjs'
import { listRepositoryFiles } from '../../../scripts/lib/repo-files.mjs'
import {
  createGitRepository,
  removeTemporaryRepositories,
  runGit,
  writeRepositoryFile,
} from './repoFixture'

const root = resolve(__dirname, '../../..')
const repositoryFiles: string[] = listRepositoryFiles(root)
const vitestSpecs = repositoryFiles.filter(file => isRelatedTestPath(file))
const guards = vitestSpecs.filter(file => file.endsWith('.guard.spec.ts'))
const resolveDependents = createFileReadDependentResolver(root)
const select = (...files: string[]): string[] => resolveDependents(files)

describe('specs that read source files instead of importing them', () => {
  it('selects every whole-tree guard for any file under src/, and for no other tree', () => {
    expect(guards).toContain('tests/unit/contexts/canvasUi.leafSubscribers.guard.spec.ts')
    expect(guards).toContain('tests/unit/app/cliErrorNextGrammar.guard.spec.ts')

    expect(select('src/shared/contracts/dto/system.ts')).toEqual(expect.arrayContaining(guards))
    expect(select('src/not/created/yet.ts')).toEqual(expect.arrayContaining(guards))
    const elsewhere = select('scripts/impact.mjs', 'README.md', 'tests/unit/a.spec.ts')
    expect(elsewhere.filter(file => guards.includes(file))).toEqual([])
  })

  it('knows the specs that sit next to the source, and no fixture', () => {
    expect(vitestSpecs).toContain('src/shared/utils/websiteUrl.spec.ts')
    expect(isRelatedTestPath('src/shared/utils/websiteUrl.guard.spec.ts')).toBe(true)
    expect(vitestSpecs.filter(file => file.startsWith('tests/fixtures/'))).toEqual([])
  })

  it('leaves guards that Playwright runs to Playwright', () => {
    expect(repositoryFiles).toContain('tests/contract/worker-cli/cli.agent-requests.guard.spec.ts')
    expect(select('src/app/cli/command.ts').filter(file => file.includes('worker-cli'))).toEqual([])
  })

  // Each row is an edit that its spec fails on, and that the local gate once let pass in silence.
  it.each([
    ['package.json', 'tests/unit/scripts/ci-repo-checks.guard.spec.ts'],
    ['.github/workflows/ci.yml', 'tests/unit/scripts/ci-repo-checks.guard.spec.ts'],
    ['.github/workflows/ci.yml', 'tests/unit/scripts/ci-main-flow.spec.ts'],
    ['.github/workflows/ci.yml', 'tests/unit/scripts/ci-unit-shards.spec.ts'],
    ['.github/pull_request_template.md', 'tests/unit/scripts/pr-template-check.spec.ts'],
    ['.github/pull_request_template.md', 'tests/unit/scripts/pr-template-ratchet-cli.spec.ts'],
    ['DEVELOPMENT.md', 'tests/unit/scripts/pnpm-toolchain.spec.ts'],
    ['DEVELOPMENT.md', 'tests/unit/scripts/impact.readFirst.spec.ts'],
    ['docs/architecture/CANVAS_STATE_RULES.md', 'tests/unit/scripts/readFirstNames.guard.spec.ts'],
    ['electron.vite.config.ts', 'tests/unit/scripts/build-config-imports.guard.spec.ts'],
    ['playwright.config.ts', 'tests/unit/scripts/e2e-workers.spec.ts'],
    ['scripts/lib/build-entries.mjs', 'tests/unit/scripts/build-config-imports.guard.spec.ts'],
    ['scripts/run-vitest-related-staged.mjs', 'tests/unit/scripts/staged-gate-empty-input.spec.ts'],
    ['scripts/lib/compatRegistry.mjs', 'tests/unit/scripts/compat-expiry-check.spec.ts'],
    [
      'tests/contract/controlSurface/__snapshots__/operationInputs/note.txt',
      'tests/contract/controlSurface/operationInputContract.spec.ts',
    ],
    ['tests/unit/app/__snapshots__/cliCore.spec.ts.snap', 'tests/unit/app/cliCore.spec.ts'],
    ['harness/architecture/tests/new.spec.ts', 'tests/unit/scripts/ci-web-suites.spec.ts'],
    ['tests/e2e/smoke.windows.spec.ts', 'tests/unit/scripts/windowsSpecCleanup.spec.ts'],
    [
      'src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useCanvasLaunchFeatures.ts',
      'tests/unit/contexts/canvasDocument.innerWiring.spec.ts',
    ],
    // The helper of the three specs that bundle the plugin host.
    [
      'src/contexts/plugins/infrastructure/pluginHostEntry.ts',
      'tests/unit/contexts/plugins/pluginHostTestFixture.ts',
    ],
    ['src/app/renderer/main.tsx', 'tests/unit/scripts/packagedAppFileSet.spec.ts'],
    ['src/app/renderer/styles/window-signals.css', 'tests/unit/contexts/windowFrameStyles.spec.ts'],
    ['src/app/renderer/styles/toast.css', 'tests/unit/terminalNode/terminalNodeStyles.spec.ts'],
    ['src/app/cli/skill/topics/read.md', 'tests/unit/app/cliGuides.spec.ts'],
    ['src/app/cli/commands/note.ts', 'tests/unit/app/cliDryRunOutput.spec.ts'],
    ['docs/cli/README.md', 'tests/unit/app/cliDocExamples.spec.ts'],
    ['docs/plugins/API.md', 'tests/unit/app/pluginGuide.packaged.spec.ts'],
    ['changelog.d/canvas-pan.md', 'tests/unit/app/cliDocCommandNames.spec.ts'],
  ])('selects for %s the spec %s', (changed, spec) => {
    expect(select(changed)).toContain(spec)
  })

  it('registers only specs that exist', () => {
    const missing = FILE_READ_DEPENDENTS.flatMap(({ tests }) => tests).filter(
      file => !vitestSpecs.includes(file),
    )
    expect(missing).toEqual([])
  })
})

describe('paths that a test writes down', () => {
  afterEach(removeTemporaryRepositories)

  function selectIn(files: Record<string, string>, ...changed: string[]): string[] {
    const repository = createGitRepository()
    for (const [path, content] of Object.entries(files)) {
      writeRepositoryFile(repository, path, content)
    }
    runGit(['add', '-A'], repository)
    return resolveFileReadDependentTests(changed, repository).sort()
  }

  it('finds a whole path, a path from any folder on, and a file name that exists once', () => {
    const specs = {
      'tests/unit/whole.spec.ts': "read(join(root, 'data/guide/start.txt'))",
      'tests/unit/relative.spec.ts': "new URL('../../data/guide/start.txt', import.meta.url)",
      'tests/unit/folder.spec.ts': 'read(`${docs}guide/start.txt`)',
      'tests/unit/name.spec.ts': "guide('start.txt')",
      'tests/unit/other.spec.ts': "read('data/guide/started.txt')",
      'tests/unit/comment.spec.ts': "// See 'data/guide/start.txt'.\n",
    }
    const changed = 'data/guide/start.txt'
    const found = ['folder', 'name', 'relative', 'whole'].map(name => `tests/unit/${name}.spec.ts`)
    expect(selectIn({ ...specs, [changed]: '' }, changed)).toEqual(found)
    // A second `start.txt` makes the bare name ambiguous.
    expect(selectIn({ ...specs, [changed]: '', 'data/start.txt': '' }, changed)).toEqual(
      found.filter(file => !file.includes('name')),
    )
  })

  it('finds a directory above the file, and the directory of a name that is put together', () => {
    const files = {
      'tests/unit/lists.spec.ts': "readdirSync('data/guide')",
      'tests/unit/template.spec.ts': 'read(`data/guide/start-${language}.txt`)',
      'tests/unit/imports.spec.ts': "import { a } from '../../data/guide'",
      'tests/unit/word.spec.ts': "expect(kind).toBe('data')",
    }
    expect(selectIn(files, 'data/guide/start-en.txt')).toEqual([
      'tests/unit/lists.spec.ts',
      'tests/unit/template.spec.ts',
    ])
  })

  it('follows the imports and calls of a script to the spec that starts it', () => {
    const files = {
      'tests/unit/tool.spec.ts': "runScript('tool.mjs')",
      'tests/unit/config.spec.ts': "read('tool.config.ts')",
      'scripts/tool.mjs': "import { part } from './lib/part.mjs'\nspawn('scripts/child.mjs')",
      'scripts/child.mjs': "import '../src/shared/runtime.mjs'",
      'scripts/lib/part.mjs': 'export const part = 1',
      'src/shared/runtime.mjs': '',
      'tool.config.ts': "import { plugin } from './scripts/lib/plugin'",
      'scripts/lib/plugin.ts': 'export const plugin = 1',
    }
    expect(selectIn(files, 'scripts/lib/part.mjs')).toContain('tests/unit/tool.spec.ts')
    expect(selectIn(files, 'src/shared/runtime.mjs')).toEqual(['tests/unit/tool.spec.ts'])
    expect(selectIn(files, 'scripts/lib/plugin.ts')).toContain('tests/unit/config.spec.ts')
  })

  it('keeps a deleted file selectable', () => {
    const files = { 'tests/unit/reads.spec.ts': "read('data/guide/gone.txt')" }
    expect(selectIn(files, 'data/guide/gone.txt')).toEqual(['tests/unit/reads.spec.ts'])
  })
})

// A path with a slash selects its test by itself. One word (docs, src) does not, because it is too
// often no path: a spec that lists such a directory needs the guard name or a registration.
//
// Not covered, on purpose: a spec whose text shows no path (it builds the application, or lists the
// whole repository through a script), and a path put together from single words.

// The word is something else in these: a directory of their own fixture, a title, a CI job, or the
// folder of a script whose name selects them.
const NOT_THE_DIRECTORY = [
  'tests/integration/process/agentProcessReaping.spec.ts build',
  'tests/unit/app/pluginGuide.packaged.spec.ts docs',
  'tests/unit/contexts/collapsedCardContent.spec.ts src',
  'tests/unit/contexts/plugins/pluginDistribution.spec.ts build',
  'tests/unit/scripts/ci-web-suites.spec.ts scripts',
  'tests/unit/scripts/pnpm-toolchain.spec.ts build',
]

/** The specs that list a top-level directory, as `spec directory`, and those that miss a new file. */
function readListings(repository: string) {
  const files: string[] = listRepositoryFiles(repository)
  // Per directory one new file of each kind. No spec can write its name: a spec that writes some path
  // in the directory, in a list of exceptions for example, still misses every other file.
  const newFiles = new Map<string, Set<string>>()
  for (const file of files.filter(path => path.includes('/'))) {
    const directory = file.slice(0, file.indexOf('/'))
    const kind = /[^/.]*([^/]*)$/.exec(file)![1]
    const names = newFiles.get(directory) ?? new Set()
    newFiles.set(directory, names.add(`${directory}/no-spec-writes-this${kind}`))
  }
  const dependents = createFileReadDependentResolver(repository)
  const selected = new Map(
    [...newFiles].map(([directory, names]) => [directory, new Set(dependents([...names]))]),
  )
  const listings = files.filter(isRelatedTestPath).flatMap(spec => {
    const source = readFileSync(join(repository, spec), 'utf8')
    if (!/ls-files|\breaddir(?:Sync)?\(|listRepositoryFiles\(|scanStylesheets\(/.test(source)) {
      return []
    }
    const words = [...source.matchAll(/(?:['"`]|\}\/)(?:\.\.?\/)*([\w.-]+)\/?['"`]/g)].map(
      match => match[1]!,
    )
    return [...new Set(words)]
      .filter(word => selected.has(word))
      .map(directory => ({ spec, directory }))
  })
  const name = ({ spec, directory }: { spec: string; directory: string }) => `${spec} ${directory}`
  return {
    listings: listings.map(name),
    unselected: listings
      .filter(({ spec, directory }) => !selected.get(directory)!.has(spec))
      .map(name)
      .sort(),
  }
}

describe('completeness', () => {
  afterEach(removeTemporaryRepositories)

  it('selects every spec that lists a top-level directory', () => {
    const { listings, unselected } = readListings(root)
    expect(listings).toContain('tests/unit/scripts/windowsSpecCleanup.spec.ts tests')
    // Name the spec `*.guard.spec.ts`, or register it in scripts/lib/file-read-dependents.mjs.
    expect(unselected).toEqual(NOT_THE_DIRECTORY)
  })

  it('is not satisfied by one path that the spec writes', () => {
    const repository = createGitRepository()
    const source = "const allowed = ['src/a/known.ts']\nreaddirSync(join(root, 'src'))"
    writeRepositoryFile(repository, 'src/a/known.ts', '')
    writeRepositoryFile(repository, 'tests/unit/scan.guard.spec.ts', source)
    writeRepositoryFile(repository, 'tests/unit/scan.spec.ts', source)
    writeRepositoryFile(repository, 'tests/unit/template.spec.ts', 'readdirSync(`${root}/src`)')
    runGit(['add', '-A'], repository)
    expect(readListings(repository).unselected).toEqual([
      'tests/unit/scan.spec.ts src',
      'tests/unit/template.spec.ts src',
    ])
  })
})
