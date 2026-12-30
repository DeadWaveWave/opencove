// @vitest-environment node
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, posix, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  FILE_READ_DEPENDENTS,
  isRelatedTestPath,
  resolveFileReadDependentTests,
} from '../../../scripts/lib/file-read-dependents.mjs'
import { listRepositoryFiles } from '../../../scripts/lib/repo-files.mjs'

const root = resolve(__dirname, '../../..')
const repositoryFiles: string[] = listRepositoryFiles(root)
const vitestSpecs = repositoryFiles.filter(file => isRelatedTestPath(file))
const select = (...files: string[]): string[] => resolveFileReadDependentTests(files, root)

describe('specs that read source files instead of importing them', () => {
  it('selects every whole-tree guard for any file under src/, and for nothing else', () => {
    const guards = vitestSpecs.filter(file => file.endsWith('.guard.spec.ts'))
    expect(guards).toContain('tests/unit/contexts/canvasUi.leafSubscribers.guard.spec.ts')
    expect(guards).toContain('tests/unit/app/cliErrorNextGrammar.guard.spec.ts')

    expect(select('src/shared/contracts/dto/system.ts')).toEqual(guards)
    expect(select('src/not/created/yet.ts')).toEqual(guards)
    expect(select('scripts/impact.mjs', 'docs/cli/README.md', 'tests/unit/a.spec.ts')).toEqual([])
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

  it('selects the stylesheet specs for a stylesheet and the guide specs for a guide', () => {
    expect(select('src/app/renderer/styles/window-header.css')).toEqual(
      expect.arrayContaining([
        'tests/unit/app/glassMaterialStylesheet.spec.ts',
        'tests/unit/shared/design/themeTokens.spec.ts',
        'tests/unit/terminalNode/terminalNodeStyles.spec.ts',
      ]),
    )
    expect(select('src/app/cli/skill/topics/read.md')).toEqual(
      expect.arrayContaining([
        'tests/unit/app/cliAgentHelpConcise.spec.ts',
        'tests/unit/app/cliSkill.spec.ts',
      ]),
    )
    expect(select('src/app/cli/command.ts')).not.toContain('tests/unit/app/cliSkill.spec.ts')
  })

  it('registers only specs that exist', () => {
    const missing = FILE_READ_DEPENDENTS.flatMap(({ tests }) => tests).filter(
      file => !vitestSpecs.includes(file),
    )
    expect(missing).toEqual([])
  })
})

// The registry and the guard name are only as good as their completeness: a spec that reads a file
// nobody selects it for fails in CI, after the local gate said nothing.
//
// Not covered, on purpose: a spec that reads one named TypeScript file. It reads that file next to
// its imports, and telling it from a path used as sample data needs the types of the call.

// These name source paths without reading them: sample input for a script, or a path rule.
const NAME_PATHS_ONLY = [
  'tests/unit/scripts/check-max-lines.spec.ts',
  'tests/unit/scripts/ci-web-suites.spec.ts',
  'tests/unit/scripts/file-read-dependents.spec.ts',
  'tests/unit/scripts/precommit-e2e-selection.spec.ts',
  'tests/unit/scripts/ui-style-check.spec.ts',
]

/** The existing `src/` directories, stylesheets and guides a spec names outside an import. */
function namedSourcePaths(source: string): string[] {
  const lists = /ls-files|\breaddir(?:Sync)?\(|listRepositoryFiles\(|scanStylesheets\(/.test(source)
  const literals = source.matchAll(
    /(?<!from |[mM]ock\(|import\(|importActual\()(['"`])(?:\.\.?\/)*(src(?:\/[^'"`$\n]*)?)/g,
  )
  return [
    ...new Set([...literals].map(match => posix.normalize(match[2]).replace(/\/$/, ''))),
  ].filter(path => {
    const absolute = join(root, path)
    if (!/^src(?:\/|$)/.test(path) || !existsSync(absolute)) {
      return false
    }
    return statSync(absolute).isDirectory() ? lists : /\.(?:css|md|html)$/.test(path)
  })
}

describe('completeness', () => {
  it('selects every spec that lists a source directory or reads a stylesheet or guide', () => {
    const selectedBy = new Map<string, string[]>()
    const selects = (path: string, spec: string): boolean => {
      if (!selectedBy.has(path)) {
        const files = repositoryFiles.filter(file => file === path || file.startsWith(`${path}/`))
        selectedBy.set(path, select(...files))
      }
      return selectedBy.get(path)!.includes(spec)
    }
    const unselected = vitestSpecs
      .filter(spec => !NAME_PATHS_ONLY.includes(spec))
      .flatMap(spec =>
        namedSourcePaths(readFileSync(join(root, spec), 'utf8'))
          .filter(path => !selects(path, spec))
          .map(path => `${spec} ${path}`),
      )
    // Name the spec `*.guard.spec.ts`, or register it in scripts/lib/file-read-dependents.mjs.
    expect(unselected).toEqual([])
  })
})
