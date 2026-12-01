// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '../../..')
const realWorkflow = readFileSync(resolve(root, '.github/workflows/ci.yml'), 'utf8')

const UNIT_JOB = 'unit-ubuntu'
const NOT_ON_PUSH = "if: github.event_name != 'push'"
const SHARD_COMMAND = /^pnpm test -- --run --shard=\$\{\{ matrix\.shard \}\}\/(\d+)$/

// The text of one job: from its `  <id>:` line to the next job.
function jobText(workflow: string, id: string): string {
  const start = workflow.indexOf(`\n  ${id}:\n`)
  if (start < 0) {
    return ''
  }
  const rest = workflow.slice(start + 1)
  const next = rest.slice(1).search(/\n {2}[a-z0-9-]+:\n/)
  return next < 0 ? rest : rest.slice(0, next + 1)
}

function runCommands(job: string): string[] {
  return [...job.matchAll(/^ {8}run: (.+)$/gm)].map(match => match[1]!.trim())
}

// What a pull request run must do with the unit suite: run all of it, split into N shards of one
// matrix, so that a shard that is missing from the matrix, or a count that disagrees with it, does
// not silently drop part of the suite.
function unitShardProblems(workflow: string): string[] {
  const problems: string[] = []
  const unit = jobText(workflow, UNIT_JOB)
  if (!unit) {
    return [`the ${UNIT_JOB} job is missing`]
  }
  if (!new RegExp(`^ {4}${NOT_ON_PUSH.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm').test(unit)) {
    problems.push(`${UNIT_JOB} must run on every event but push: ${NOT_ON_PUSH}`)
  }
  if (!/^ {6}fail-fast: false$/m.test(unit)) {
    problems.push(`${UNIT_JOB} must set fail-fast: false, so every shard reports`)
  }
  const matrix = /^ {8}shard: \[([\d, ]+)\]$/m.exec(unit)?.[1]
  const shards = matrix?.split(',').map(value => Number(value.trim())) ?? []
  const commands = runCommands(unit).filter(
    command => command.includes('vitest') || /\btest\b/.test(command),
  )
  const shardCommands = commands.filter(command => SHARD_COMMAND.test(command))
  if (shardCommands.length !== 1 || commands.length !== 1) {
    problems.push(
      `${UNIT_JOB} must run exactly one test command, pnpm test -- --run --shard=\${{ matrix.shard }}/N (got ${commands.join(' | ') || 'none'})`,
    )
    return problems
  }
  const count = Number(SHARD_COMMAND.exec(shardCommands[0]!)![1])
  const expected = Array.from({ length: count }, (_, index) => index + 1)
  if (JSON.stringify(shards) !== JSON.stringify(expected)) {
    problems.push(
      `${UNIT_JOB} matrix shard [${shards.join(', ')}] must be [${expected.join(', ')}] to match /${count}`,
    )
  }
  if (count < 2) {
    problems.push(`${UNIT_JOB} must split the suite into at least 2 shards`)
  }
  const stepStart = unit.lastIndexOf('      - name:', unit.indexOf('run: pnpm test -- --run'))
  const stepBody = unit.slice(
    stepStart,
    unit.indexOf('\n      - name:', stepStart + 1) + 1 || undefined,
  )
  if (/^ {8}(if|continue-on-error):/m.test(stepBody)) {
    problems.push(`the ${UNIT_JOB} test step must have no if or continue-on-error`)
  }
  return problems
}

function ciUbuntuProblems(workflow: string): string[] {
  const problems: string[] = []
  const job = jobText(workflow, 'ci-ubuntu')
  const commands = runCommands(job)
  if (commands.some(command => command.startsWith('pnpm test -- --run'))) {
    problems.push('ci-ubuntu must not run the unit suite on pull requests: the shards do')
  }
  if (
    !/- name: Unit tests with coverage \(main\)\n {8}if: github\.event_name == 'push'\n {8}run: pnpm test:coverage\n/.test(
      job,
    )
  ) {
    problems.push('ci-ubuntu must keep pnpm test:coverage on push, with no change')
  }
  return problems
}

function mutate(text: string, from: string, to: string): string {
  expect(text, `mutation anchor: ${from}`).toContain(from)
  return text.replace(from, to)
}

const CANONICAL = 'pnpm test -- --run --shard=${{ matrix.shard }}/3'

describe('ci.yml unit test shards', () => {
  it('runs the whole unit suite on pull requests as a matrix of shards', () => {
    expect(unitShardProblems(realWorkflow)).toEqual([])
    expect(ciUbuntuProblems(realWorkflow)).toEqual([])
  })

  it('splits the suite into the shard count that the matrix covers', () => {
    const unit = jobText(realWorkflow, UNIT_JOB)
    expect(runCommands(unit)).toContain(CANONICAL)
    expect(unit).toContain('shard: [1, 2, 3]')
  })

  // Each row breaks a copy of the real workflow in one way; the guard must name it.
  const inUnit = (from: string, to: string) => () => {
    const unit = jobText(realWorkflow, UNIT_JOB)
    return realWorkflow.replace(unit, mutate(unit, from, to))
  }
  it.each([
    [
      'a matrix shorter than the shard count',
      inUnit('shard: [1, 2, 3]', 'shard: [1, 2]'),
      'must be [1, 2, 3] to match /3',
    ],
    [
      'a shard count larger than the matrix',
      inUnit(CANONICAL, 'pnpm test -- --run --shard=${{ matrix.shard }}/4'),
      'must be [1, 2, 3, 4] to match /4',
    ],
    ['a changed-only run', inUnit(CANONICAL, `${CANONICAL} --changed`), 'exactly one test command'],
    [
      'a file filter',
      inUnit(CANONICAL, `${CANONICAL} tests/unit/scripts`),
      'exactly one test command',
    ],
    [
      'a related-files run',
      inUnit(CANONICAL, 'pnpm test -- --run --related src/main.ts'),
      'exactly one test command',
    ],
    ['no shard at all', inUnit(CANONICAL, 'pnpm test -- --run'), 'exactly one test command'],
    ['also on push', inUnit(`    ${NOT_ON_PUSH}\n`, ''), 'must run on every event but push'],
    ['fail-fast on', inUnit('      fail-fast: false\n', ''), 'must set fail-fast: false'],
    [
      'a test step that may fail',
      inUnit(
        `        run: ${CANONICAL}`,
        `        continue-on-error: true\n        run: ${CANONICAL}`,
      ),
      'no if or continue-on-error',
    ],
    [
      'a missing job',
      () => realWorkflow.replace(`\n  ${UNIT_JOB}:\n`, '\n  other-job:\n'),
      'is missing',
    ],
  ])('reports %s', (_name, workflow, expected) => {
    expect(unitShardProblems(workflow()).join('\n')).toContain(expected)
  })

  it.each([
    [
      'the unit suite kept in ci-ubuntu on pull requests',
      () =>
        mutate(
          realWorkflow,
          '      - name: Unit tests with coverage (main)\n',
          `      - name: Unit tests (PR)\n        ${NOT_ON_PUSH}\n        run: pnpm test -- --run\n\n      - name: Unit tests with coverage (main)\n`,
        ),
      'must not run the unit suite on pull requests',
    ],
    [
      'coverage dropped on push',
      () => mutate(realWorkflow, 'run: pnpm test:coverage', 'run: pnpm test'),
      'must keep pnpm test:coverage on push',
    ],
    [
      'coverage no longer limited to push',
      () =>
        mutate(
          realWorkflow,
          "        if: github.event_name == 'push'\n        run: pnpm test:coverage",
          '        run: pnpm test:coverage',
        ),
      'must keep pnpm test:coverage on push',
    ],
  ])('reports %s', (_name, workflow, expected) => {
    expect(ciUbuntuProblems(workflow()).join('\n')).toContain(expected)
  })
})
