import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createGitRepository,
  removeTemporaryRepositories,
  repositoryRoot,
  runGit,
  runScript,
  writeRepositoryFile,
} from './repoFixture'

function repositoryWithStaged(...paths: string[]): string {
  const root = createGitRepository()
  for (const path of paths) {
    writeRepositoryFile(root, path, 'Neutral text\n')
  }
  runGit(['add', '-A'], root)
  return root
}

const gates = [
  { name: 'E2E', script: 'run-precommit-e2e.mjs', args: [] },
  {
    name: 'native contracts',
    script: 'run-terminal-recovery-native-tests.mjs',
    args: ['--staged'],
  },
]

describe.each(gates)('$name gate of a documentation-only commit', ({ script, args }) => {
  afterEach(removeTemporaryRepositories)

  it('says that it ran nothing, and why', () => {
    const root = repositoryWithStaged('CHANGELOG.md', 'docs/development/guide.md')
    const result = runScript(script, root, args)
    expect(result.stdout).toContain('SKIPPED: only documentation is staged')
    expect(result.status).toBe(0)
  })

  // The fixture has neither a test script nor Vitest, so a gate that starts its tests fails.
  it('starts its tests once anything else is staged', () => {
    const root = repositoryWithStaged('CHANGELOG.md', 'src/app/cli/skill/SKILL.md')
    const result = runScript(script, root, args)
    expect(result.stdout).not.toContain('SKIPPED')
    expect(result.status).not.toBe(0)
  }, 20_000)
})

it('lets only the local quick gate skip the native contracts', () => {
  const { scripts } = JSON.parse(readFileSync(join(repositoryRoot, 'package.json'), 'utf8'))
  const workflow = readFileSync(join(repositoryRoot, '.github/workflows/ci.yml'), 'utf8')
  expect(scripts['verify:quick']).toContain('pnpm test:terminal-recovery:native --staged && ')
  expect(scripts['verify:full']).toContain('pnpm test:terminal-recovery:native && ')
  expect(workflow).not.toMatch(/terminal-recovery[^\n]*--staged/)
})
