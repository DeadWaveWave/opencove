// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { dryRunFrom } from '../../../scripts/lib/ci-capacity-rerun.mjs'
import { E2E_SHARD_COUNTS, planShards } from '../../../scripts/lib/e2e-shards.mjs'
import { selectMacosPlatformE2E } from '../../../scripts/lib/macos-platform-e2e.mjs'
import { QUICK_E2E_GROUPS } from '../../../scripts/precommit-e2e-selection.mjs'
import { shardBaselineFixture } from './fixtures/e2e-shard-baseline'

const rootDir = resolve(import.meta.dirname, '../../..')
const read = (path: string) => readFileSync(resolve(rootDir, path), 'utf8')
const ciWorkflow = read('.github/workflows/ci.yml')
const rerunWorkflow = read('.github/workflows/ci-capacity-rerun.yml')

function jobIds(workflow: string): string[] {
  const jobs = workflow.slice(workflow.indexOf('\njobs:\n'))
  return [...jobs.matchAll(/^ {2}([a-z0-9-]+):$/gm)].map(match => match[1]!)
}

function jobText(workflow: string, id: string): string {
  const ids = jobIds(workflow)
  const start = workflow.indexOf(`\n  ${id}:\n`)
  expect(start, `job ${id}`).toBeGreaterThanOrEqual(0)
  const next = ids[ids.indexOf(id) + 1]
  const end = next ? workflow.indexOf(`\n  ${next}:\n`, start + 1) : workflow.length
  return workflow.slice(start + 1, end)
}

type Step = { name: string; text: string }
function stepsOf(job: string): Step[] {
  const lines = job.split('\n')
  const starts = lines.flatMap((line, index) => (/^ {6}- name: /.test(line) ? [index] : []))
  return starts.map((start, position) => {
    let end = starts[position + 1] ?? lines.length
    while (end > start + 1 && !lines[end - 1]!.trim()) {
      end -= 1
    }
    const text = lines.slice(start, end).join('\n')
    return { name: lines[start]!.replace(/^ {6}- name: /, ''), text }
  })
}
const runLineOf = (step: Step) => /^ {8}run: (.+)$/m.exec(step.text)?.[1]
// A mutation whose target is gone yields text no guard can read, so that the guard's own named
// test fails with its own message instead of the whole file failing while it is collected.
const mutate = (text: string, from: string, to: string) =>
  text.includes(from) ? text.replace(from, to) : `MUTATION TARGET MISSING: ${from}`

// Everything the macOS platform job of a pull request does besides setting up and building, and
// the E2E files that its own script selects.
const SETUP_COMMANDS = ['pnpm install --frozen-lockfile', 'pnpm build']
const PLATFORM_E2E_COMMAND = 'node scripts/run-macos-platform-e2e.mjs'
const LOWEST_STEP = 'Pick the shard that also runs the macOS platform checks'
// Per-step limits of the moved checks. macos-platform had only its 40 minute job limit: its
// measured steps were at most 250 s (contracts) and 12 s or 8 s (the other two), so these keep
// 3.6x and 25x headroom over the maximum.
const MOVED_TIMEOUTS: Record<string, number> = {
  'pnpm test:contract:worker-cli': 15,
  'pnpm exec vitest run --pool=forks --maxWorkers=1 ".mac.spec."': 5,
  'node scripts/run-terminal-recovery-native-tests.mjs --worker-ownership': 5,
}
const SHARD_CONDITION = 'if: ${{ !cancelled() && matrix.shard == steps.lowest.outputs.shard }}'

function movedCheckProblems(workflow: string): string[] {
  const problems: string[] = []
  const platform = jobText(workflow, 'macos-platform')
  const shards = jobText(workflow, 'ci-macos')
  if (!/^ {4}if: github\.event_name == 'pull_request'$/m.test(platform)) {
    problems.push('macos-platform must run on pull requests only')
  }
  const moved = stepsOf(platform).filter(step => {
    const run = runLineOf(step)
    return run && !SETUP_COMMANDS.includes(run) && run !== PLATFORM_E2E_COMMAND
  })
  if (moved.length === 0) {
    problems.push('macos-platform has no check besides its E2E files: the guard reads nothing')
  }
  for (const step of moved) {
    const copy = stepsOf(shards).find(candidate => runLineOf(candidate) === runLineOf(step))
    if (!copy) {
      problems.push(`ci-macos does not run what macos-platform runs: ${runLineOf(step)}`)
    } else if (!copy.text.includes(`        ${SHARD_CONDITION}`)) {
      problems.push(`${copy.name}: must run in the lowest shard only (${SHARD_CONDITION})`)
    }
    const run = runLineOf(step)!
    const limit = MOVED_TIMEOUTS[run]
    if (copy && !new RegExp(`^ {8}timeout-minutes: ${limit ?? '\\d+'}$`, 'm').test(copy.text)) {
      problems.push(`${copy.name}: needs its own timeout-minutes${limit ? `: ${limit}` : ''}`)
    }
  }
  const lowest = stepsOf(shards).find(step => step.name === LOWEST_STEP)
  if (
    !lowest ||
    !lowest.text.includes('id: lowest') ||
    !/run: .*node scripts\/plan-e2e-shards\.mjs --os macos --lowest-shard/.test(lowest.text) ||
    !lowest.text.includes('>> "$GITHUB_OUTPUT"')
  ) {
    problems.push(`ci-macos needs the step "${LOWEST_STEP}" with id lowest`)
  }
  if (
    /^ {4}if: .*push/m.test(shards) ||
    !/^ {4}if: github\.event_name != 'pull_request'$/m.test(shards)
  ) {
    problems.push('ci-macos must run on push and manual runs')
  }
  return problems
}

describe('the macOS checks of a push run', () => {
  it('leave macos-platform on pull requests and run in the lowest ci-macos shard', () => {
    expect(movedCheckProblems(ciWorkflow)).toEqual([])
  })

  it('moves the three checks that only macos-platform ran', () => {
    const platform = jobText(ciWorkflow, 'macos-platform')
    const moved = stepsOf(platform)
      .map(runLineOf)
      .filter(run => run && !SETUP_COMMANDS.includes(run) && run !== PLATFORM_E2E_COMMAND)
    expect(moved).toEqual([
      'pnpm test:contract:worker-cli',
      'pnpm exec vitest run --pool=forks --maxWorkers=1 ".mac.spec."',
      'node scripts/run-terminal-recovery-native-tests.mjs --worker-ownership',
    ])
  })

  const inShards = (from: string, to: string) =>
    ciWorkflow.replace(
      jobText(ciWorkflow, 'ci-macos'),
      mutate(jobText(ciWorkflow, 'ci-macos'), from, to),
    )
  const MOVED = '        if: ${{ !cancelled() && matrix.shard == steps.lowest.outputs.shard }}\n'
  it.each([
    [
      'the Worker CLI contracts dropped from the shard',
      inShards('        run: pnpm test:contract:worker-cli', '        run: echo moved'),
      'ci-macos does not run what macos-platform runs: pnpm test:contract:worker-cli',
    ],
    [
      'the macOS-only Vitest files dropped from the shard',
      inShards(
        '        run: pnpm exec vitest run --pool=forks --maxWorkers=1 ".mac.spec."',
        '        run: echo moved',
      ),
      'ci-macos does not run what macos-platform runs: pnpm exec vitest',
    ],
    [
      'the ownership contracts dropped from the shard',
      inShards(
        '        run: node scripts/run-terminal-recovery-native-tests.mjs --worker-ownership',
        '        run: echo moved',
      ),
      'ci-macos does not run what macos-platform runs: node scripts/run-terminal-recovery-native-tests.mjs',
    ],
    [
      'a moved check that runs in every shard',
      inShards(`${MOVED}        timeout-minutes: 15\n`, '        timeout-minutes: 15\n'),
      'must run in the lowest shard only',
    ],
    [
      'macos-platform still running on push',
      mutate(
        ciWorkflow,
        "    if: github.event_name == 'pull_request'\n    name: macOS platform",
        '    name: macOS platform',
      ),
      'must run on pull requests only',
    ],
    [
      'a moved step without its timeout',
      inShards(
        '        timeout-minutes: 15\n        run: pnpm test:contract',
        '        run: pnpm test:contract',
      ),
      'needs its own timeout-minutes: 15',
    ],
    [
      'a moved step with a longer timeout than the measured work needs',
      inShards(
        '        timeout-minutes: 5\n        run: pnpm exec vitest',
        '        timeout-minutes: 60\n        run: pnpm exec vitest',
      ),
      'needs its own timeout-minutes: 5',
    ],
    [
      'no step that picks the shard',
      inShards('        id: lowest\n', '        id: other\n'),
      'needs the step "Pick the shard',
    ],
    [
      'ci-macos skipped on push',
      mutate(
        ciWorkflow,
        "    if: github.event_name != 'pull_request'\n    strategy:",
        "    if: github.event_name == 'workflow_dispatch'\n    strategy:",
      ),
      'ci-macos must run on push and manual runs',
    ],
  ])('reports %s', (_name, workflow, expected) => {
    expect(movedCheckProblems(workflow).join('\n')).toContain(expected)
  })

  it('still runs every macOS-only and core E2E file on push, in the planned macOS shards', () => {
    const { ids, baseline } = shardBaselineFixture('macos')
    const planned = new Set(
      planShards(ids, baseline, E2E_SHARD_COUNTS.macos).shards.flatMap(shard => shard.files),
    )
    const selection = selectMacosPlatformE2E({
      trackedFiles: execFileSync('git', ['ls-files', '-z', '--', 'tests/e2e'], {
        cwd: rootDir,
        encoding: 'utf8',
      })
        .split('\0')
        .filter(Boolean),
      coreTests: QUICK_E2E_GROUPS.core.tests,
    })
    expect(selection.length).toBeGreaterThan(0)
    for (const file of selection) {
      expect(planned.has(file), `${file} must be in a macOS shard`).toBe(true)
    }
  })
})

const REPEAT_STEP = 'Repeat the changed E2E specs (shard)'
const SHARD_STEP = 'E2E tests (shard)'

function repeatProblems(workflow: string): string[] {
  const problems: string[] = []
  const job = jobText(workflow, 'e2e-ubuntu')
  const names = stepsOf(job).map(step => step.name)
  const repeat = stepsOf(job).find(step => step.name === REPEAT_STEP)
  if (!repeat) {
    return [`e2e-ubuntu has no step "${REPEAT_STEP}"`]
  }
  if (names.indexOf(REPEAT_STEP) !== names.indexOf(SHARD_STEP) + 1) {
    problems.push('the repeat must be the step right after the shard run')
  }
  const lines = repeat.text.split('\n')
  if (!lines.includes("        if: github.event_name != 'push'")) {
    problems.push(
      "the repeat runs on pull requests and manual runs only: if: github.event_name != 'push'",
    )
  }
  if (!/^ {8}timeout-minutes: \d+$/m.test(repeat.text)) {
    problems.push('the repeat needs its own timeout-minutes')
  }
  if (/continue-on-error/.test(repeat.text)) {
    problems.push('the repeat must not use continue-on-error')
  }
  if (
    !lines.includes(
      '        run: xvfb-run -a -s "-screen 0 1600x1200x24" node scripts/run-changed-e2e-repeat.mjs --os ubuntu --shard ${{ matrix.shard }}',
    )
  ) {
    problems.push('the repeat must run scripts/run-changed-e2e-repeat.mjs for its own shard')
  }
  if (/e2e-durations|OPENCOVE_E2E_JSON_REPORT/.test(repeat.text)) {
    problems.push('the repeat must not write into the duration artifacts')
  }
  if (!lines.includes("          OPENCOVE_E2E_RETRIES: '0'")) {
    problems.push("the repeat runs with retries off: OPENCOVE_E2E_RETRIES: '0'")
  }
  // The duration summary, the budget and the judges read the first run's file only.
  const upload = stepsOf(job).find(step => step.name === 'Upload E2E durations')
  if (!upload?.text.includes('path: artifacts/e2e-durations/ubuntu-${{ matrix.shard }}.json')) {
    problems.push('the duration upload must stay the one file of the shard run')
  }
  const others = stepsOf(job).filter(step => ![REPEAT_STEP].includes(step.name))
  if (others.some(step => /e2e-repeat/.test(step.text))) {
    problems.push('no other step may read the repeat results')
  }
  if (
    !/fetch-depth: \$\{\{ github\.event_name == 'pull_request' && 2 \|\| /.test(
      stepsOf(job)[0]!.text,
    )
  ) {
    problems.push('the checkout needs fetch-depth 2 for pull requests, to diff against the base')
  }
  if (!stepsOf(job)[0]!.text.includes("(github.event_name == 'workflow_dispatch' && '0' || 1)")) {
    problems.push(
      "a manual run needs the full history: fetch-depth '0' quoted, since 0 is falsy in an expression",
    )
  }
  return problems
}

describe('the repeat of the changed E2E specs', () => {
  it('runs after the shard run, outside push runs, writing nothing the summary reads', () => {
    expect(repeatProblems(ciWorkflow)).toEqual([])
  })

  it('exists only in the Ubuntu E2E shards', () => {
    for (const id of jobIds(ciWorkflow).filter(name => name !== 'e2e-ubuntu')) {
      expect(jobText(ciWorkflow, id), id).not.toContain('run-changed-e2e-repeat')
    }
  })

  it.each([
    [
      'the repeat writing into the duration artifacts',
      mutate(
        ciWorkflow,
        `      - name: ${REPEAT_STEP}\n`,
        `      - name: ${REPEAT_STEP}\n        env:\n          OPENCOVE_E2E_JSON_REPORT: artifacts/e2e-durations/ubuntu-\${{ matrix.shard }}.json\n`,
      ),
      'must not write into the duration artifacts',
    ],
    [
      'the repeat on push runs',
      mutate(
        ciWorkflow,
        "        if: github.event_name != 'push'\n        timeout-minutes",
        '        timeout-minutes',
      ),
      'pull requests and manual runs only',
    ],
    [
      'a repeat that cannot fail the job',
      mutate(
        ciWorkflow,
        `      - name: ${REPEAT_STEP}\n`,
        `      - name: ${REPEAT_STEP}\n        continue-on-error: true\n`,
      ),
      'must not use continue-on-error',
    ],
    [
      'a repeat without its timeout',
      ciWorkflow.replace(
        /(Repeat the changed E2E specs \(shard\)\n(?: {8}.*\n)*?) {8}timeout-minutes: \d+\n/,
        '$1',
      ),
      'needs its own timeout-minutes',
    ],
    [
      'a manual run whose fetch-depth 0 is a falsy number',
      mutate(ciWorkflow, "&& '0' || 1)", '&& 0 || 1)'),
      "fetch-depth '0' quoted",
    ],
    [
      'a shallow checkout',
      mutate(
        ciWorkflow,
        "fetch-depth: ${{ github.event_name == 'pull_request' && 2 ||",
        "fetch-depth: ${{ github.event_name == 'pull_request' && 1 ||",
      ),
      'fetch-depth 2',
    ],
  ])('reports %s', (_name, workflow, expected) => {
    expect(repeatProblems(workflow).join('\n')).toContain(expected)
  })
})

function rerunProblems(workflow: string): string[] {
  const problems: string[] = []
  const top = workflow.slice(0, workflow.indexOf('\njobs:\n'))
  if (!/^on:\n {2}workflow_run:\n {4}workflows: \[CI\]\n {4}types: \[completed\]\n/m.test(top)) {
    problems.push('it runs on workflow_run of CI, completed')
  }
  if (
    !/ {2}workflow_dispatch:\n {4}inputs:\n {6}run_id:\n(?: {8}.*\n)*? {6}dry_run:\n(?: {8}.*\n)*? {8}default: true\n/.test(
      top,
    )
  ) {
    problems.push('workflow_dispatch takes run_id and dry_run, dry_run defaulting to true')
  }
  if (/pull_request_target|\n {2}pull_request:/.test(top)) {
    problems.push('it must not run on pull request events')
  }
  if (!/^permissions:\n {2}actions: write\n {2}checks: read\n {2}contents: read\n\n/m.test(top)) {
    problems.push('permissions must be exactly actions: write, checks: read, contents: read')
  }
  const job = jobText(workflow, jobIds(workflow)[0]!)
  const steps = stepsOf(job)
  const checkout = steps.filter(step => /uses: actions\/checkout@/.test(step.text))
  if (
    checkout.length !== 1 ||
    !checkout[0]!.text.includes('ref: ${{ github.event.repository.default_branch }}') ||
    !checkout[0]!.text.includes('persist-credentials: false')
  ) {
    problems.push('it checks out the default branch only, once, without credentials')
  }
  const runs = steps.map(runLineOf).filter(Boolean)
  if (runs.join('|') !== 'node scripts/ci-capacity-rerun.mjs') {
    problems.push('the only command it runs is node scripts/ci-capacity-rerun.mjs')
  }
  if (/\$\{\{\s*github\.event\.workflow_run\.(head|pull|display|name)/.test(workflow)) {
    problems.push('it must not put fields the pull request controls into an expression')
  }
  for (const line of [
    'GITHUB_TOKEN: ${{ github.token }}',
    'RUN_ID: ${{ github.event.workflow_run.id || inputs.run_id }}',
    "DRY_RUN: ${{ github.event_name == 'workflow_dispatch' && inputs.dry_run || 'false' }}",
  ]) {
    if (!job.includes(`          ${line}`)) {
      problems.push(`missing ${line}`)
    }
  }
  if (!/^ {4}timeout-minutes: \d+$/m.test(job)) {
    problems.push('the job needs a timeout')
  }
  if (/continue-on-error/.test(job)) {
    problems.push('the job must not use continue-on-error')
  }
  return problems
}

// What `env.DRY_RUN` becomes for each trigger. The expression is the one shape the workflow uses:
// an && / || chain, where an event that is not a manual run yields the string 'false'.
function dryRunEnv(workflow: string, event: string, dryRunInput?: boolean): string {
  const expression = /DRY_RUN: \$\{\{ (.+) \}\}/.exec(workflow)?.[1]
  expect(expression).toBe("github.event_name == 'workflow_dispatch' && inputs.dry_run || 'false'")
  const declared = /dry_run:\n(?: {8}.*\n)*? {8}default: (true|false)\n/.exec(workflow)?.[1]
  const input = dryRunInput ?? declared === 'true'
  return String((event === 'workflow_dispatch' && input) || 'false')
}

describe('the DRY_RUN of ci-capacity-rerun.yml', () => {
  it('is a real run for a workflow_run trigger', () => {
    expect(dryRunEnv(rerunWorkflow, 'workflow_run')).toBe('false')
    expect(dryRunFrom({ DRY_RUN: dryRunEnv(rerunWorkflow, 'workflow_run') })).toBe(false)
  })

  it('is a dry run for a manual run that leaves the default', () => {
    expect(dryRunFrom({ DRY_RUN: dryRunEnv(rerunWorkflow, 'workflow_dispatch') })).toBe(true)
  })

  it('is a real run only for a manual run that turns dry_run off', () => {
    expect(dryRunFrom({ DRY_RUN: dryRunEnv(rerunWorkflow, 'workflow_dispatch', false) })).toBe(
      false,
    )
    expect(dryRunFrom({ DRY_RUN: dryRunEnv(rerunWorkflow, 'workflow_dispatch', true) })).toBe(true)
  })

  it('is a dry run when the variable is missing', () => {
    expect(dryRunFrom({})).toBe(true)
  })
})

describe('ci-capacity-rerun.yml', () => {
  it('runs only the decision script, with the least permissions, on the default branch', () => {
    expect(rerunProblems(rerunWorkflow)).toEqual([])
  })

  it.each([
    [
      'a write permission beyond actions',
      mutate(rerunWorkflow, '  contents: read\n', '  contents: write\n'),
      'permissions must be',
    ],
    [
      'issues: write added',
      mutate(rerunWorkflow, '  contents: read\n', '  contents: read\n  issues: write\n'),
      'permissions must be',
    ],
    ['checks: read dropped', mutate(rerunWorkflow, '  checks: read\n', ''), 'permissions must be'],
    [
      'a pull request trigger',
      mutate(rerunWorkflow, '\nconcurrency:', '\n  pull_request_target:\n\nconcurrency:'),
      'must not run on pull request events',
    ],
    [
      'a checkout of the pull request head',
      mutate(
        rerunWorkflow,
        'ref: ${{ github.event.repository.default_branch }}',
        'ref: ${{ github.event.workflow_run.head_sha }}',
      ),
      'default branch only',
    ],
    [
      'credentials left in the checkout',
      mutate(rerunWorkflow, '          persist-credentials: false\n', ''),
      'default branch only',
    ],
    [
      'another command',
      mutate(
        rerunWorkflow,
        'run: node scripts/ci-capacity-rerun.mjs',
        'run: node scripts/ci-capacity-rerun.mjs && pnpm install',
      ),
      'the only command it runs',
    ],
    [
      'a dry run on every event',
      mutate(rerunWorkflow, "inputs.dry_run || 'false' }}", "inputs.dry_run || 'true' }}"),
      'missing DRY_RUN',
    ],
    [
      'a dry-run default of false',
      mutate(rerunWorkflow, 'default: true', 'default: false'),
      'dry_run defaulting to true',
    ],
  ])('reports %s', (_name, workflow, expected) => {
    expect(rerunProblems(workflow).join('\n')).toContain(expected)
  })
})
