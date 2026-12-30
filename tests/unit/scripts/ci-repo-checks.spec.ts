import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { expandChecks } from '../../../scripts/lib/parallel-checks.mjs'

const rootDir = resolve(import.meta.dirname, '../../..')

describe('repository checks wiring', () => {
  it('runs `pnpm verify:repo` unconditionally in the ci-ubuntu job', async () => {
    const workflow = await readFile(resolve(rootDir, '.github/workflows/ci.yml'), 'utf8')
    const start = workflow.indexOf('  ci-ubuntu:')
    const nextJob = workflow.slice(start + 1).search(/\n {2}[a-z0-9-]+:\n/)
    const job = workflow.slice(start, nextJob < 0 ? undefined : start + 1 + nextJob)

    const step = job.split(/\n {6}- name: /).find(block => block.startsWith('Repository checks'))
    expect(step).toBeDefined()
    expect(step).toContain('run: pnpm verify:repo')
    expect(step).not.toMatch(/^\s+if:/m)
    expect(job.indexOf('- name: Repository checks')).toBeGreaterThan(
      job.indexOf('- name: Install dependencies'),
    )
    expect(workflow).toMatch(/on:\n {2}push:\n {4}branches: \[main\]\n {2}pull_request:/)
  })

  it('runs every repository check and leaves no husky or lint-staged setup', async () => {
    const pkg = JSON.parse(await readFile(resolve(rootDir, 'package.json'), 'utf8'))
    const checksOf = (script: string) =>
      expandChecks(pkg.scripts, [script])
        .map(check => check.name)
        .toSorted()

    const repositoryChecks = [
      'arch:check',
      'compat:check',
      'deadcode:check',
      'line-check',
      'naming-check',
      'test-gates:check',
      'test-types:check',
      'ui:style-check',
    ]
    expect(checksOf('verify:repo')).toEqual(repositoryChecks)
    expect(pkg.scripts['verify:checks'].startsWith('pnpm lint:fix && ')).toBe(true)
    pkg.scripts['verify:checks'] = pkg.scripts['verify:checks'].slice('pnpm lint:fix && '.length)
    expect(checksOf('verify:checks')).toEqual(
      [
        ...repositoryChecks,
        'check',
        'e2e:budget:staged',
        'format-check:staged',
        'lint',
        'secret-check:staged',
      ].toSorted(),
    )
    expect(pkg.scripts['compat:check']).toBe('node scripts/check-compat-expiry.mjs')
    expect(pkg.scripts['line-check']).toBe('node scripts/check-max-lines.mjs')
    expect(pkg.scripts['naming-check']).toBe('node scripts/check-naming.mjs')
    expect(pkg.scripts['ui:style-check']).toBe('node scripts/check-ui-styles.mjs')
    // S9 of #647 retired the canvas-state ratchet: the type-aware rule and the forbidden-text rule
    // of `harness/architecture/rules.json` hold what its counters held.
    expect(pkg.scripts['canvas:state-check']).toBeUndefined()
    expect(pkg.scripts['canvas:state-ratchet']).toBeUndefined()
    expect(pkg.scripts['test-gates:check']).toBe('node scripts/check-test-gates.mjs')
    expect(pkg.scripts['test-gates:ratchet']).toBe(
      'node scripts/check-test-gates.mjs --update-ratchet',
    )
    expect(pkg.scripts.prepare).toBeUndefined()
    expect(pkg['lint-staged']).toBeUndefined()
    expect(pkg.devDependencies.husky).toBeUndefined()
    expect(pkg.devDependencies['lint-staged']).toBeUndefined()
  })
})

// Built at runtime so no file in the repository carries the removed flag.
const REMOVED_FLAG = `--${'boot'}strap`

describe('ratchet guard wiring', () => {
  it('keeps --accept-rise and the removed regenerate flag out of every package script', async () => {
    const pkg = JSON.parse(await readFile(resolve(rootDir, 'package.json'), 'utf8'))

    for (const [name, command] of Object.entries<string>(pkg.scripts)) {
      expect(command, name).not.toContain('--accept-rise')
      expect(command, name).not.toContain(REMOVED_FLAG)
    }
    expect(pkg.scripts['ratchet:rises']).toBe('node scripts/ratchet-rises.mjs')
  })

  it('leaves no tracked text file that mentions the removed regenerate flag', () => {
    const extensions = ['mjs', 'cjs', 'js', 'ts', 'tsx', 'json', 'md', 'yml', 'yaml']
    const mentions = (text: string) =>
      spawnSync(
        'git',
        ['grep', '-lF', '-e', text, '--', ...extensions.map(extension => `*.${extension}`)],
        { cwd: rootDir, encoding: 'utf8' },
      )
    // The search finds what is there, so an empty answer means that nothing mentions the flag.
    expect(mentions('"verify:repo"').stdout.split('\n')).toContain('package.json')
    expect(mentions(REMOVED_FLAG)).toMatchObject({ status: 1, stdout: '', stderr: '' })
  })

  it('skips only the description step, and only for a pull request that Dependabot opened', async () => {
    const workflow = await readFile(
      resolve(rootDir, '.github/workflows/pr-template-check.yml'),
      'utf8',
    )
    const conditions = Object.fromEntries(
      workflow
        .split(/^ {6}- name: /m)
        .slice(1)
        .map(step => [step.split('\n')[0], /^ {8}if: (.+)$/m.exec(step)?.[1] ?? null]),
    )

    // Dependabot writes its own description. The author, not the actor: a person who re-runs the
    // check of a Dependabot pull request must not bring the failure back.
    expect(conditions).toEqual({
      Checkout: null,
      'Make sure the base and head commits are available': null,
      'Setup Node.js': null,
      'Validate PR description template':
        "github.event.pull_request.user.login != 'dependabot[bot]'",
      'Check the co-change index reproduces': '${{ !cancelled() }}',
    })
  })

  it('runs the description check with full history and hands the rises to the validator', async () => {
    const workflow = await readFile(
      resolve(rootDir, '.github/workflows/pr-template-check.yml'),
      'utf8',
    )
    const script = await readFile(resolve(rootDir, 'scripts/check-pr-template.mjs'), 'utf8')

    expect(workflow).toMatch(/uses: actions\/checkout@\S+\n\s+with:\n\s+fetch-depth: 0/)
    expect(workflow).toContain('run: node scripts/check-pr-template.mjs')
    expect(script).toMatch(/validatePullRequestBody\(readPullRequestBody\(\), \{[^}]*ratchetRises/)
    expect(script).toContain('collectRatchetRises(')
  })

  it('imports only node: built-ins and sibling relative modules in the ratchet libraries', async () => {
    for (const file of ['scripts/lib/ratchet.mjs', 'scripts/lib/ratchet-git.mjs']) {
      const source = await readFile(resolve(rootDir, file), 'utf8')
      const specifiers = [...source.matchAll(/^import[^'"]*['"]([^'"]+)['"]/gm)].map(
        match => match[1],
      )
      expect(specifiers.length, file).toBeGreaterThan(0)
      for (const specifier of specifiers) {
        expect(
          specifier.startsWith('node:') || specifier.startsWith('./'),
          `${file}: ${specifier}`,
        ).toBe(true)
      }
    }
  })
})
