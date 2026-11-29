import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const realWorkflow = readFileSync(
  resolve(import.meta.dirname, '../../../.github/workflows/ci.yml'),
  'utf8',
)

// The text of one job: from its `  <id>:` line to the next job.
function jobText(workflow: string, id: string): string {
  const start = workflow.indexOf(`\n  ${id}:\n`)
  expect(start, `job ${id}`).toBeGreaterThanOrEqual(0)
  const rest = workflow.slice(start + 1)
  const next = rest.slice(1).search(/\n {2}[a-z0-9-]+:\n/)
  return next < 0 ? rest : rest.slice(0, next + 1)
}

interface Step {
  name: string
  body: string
}

function steps(job: string): Step[] {
  const lines = job.split('\n')
  const found: Step[] = []
  lines.forEach((line, index) => {
    const match = /^ {6}- name: (.+)$/.exec(line)
    if (!match) {
      return
    }
    let end = index + 1
    while (end < lines.length && !/^ {6}- name: /.test(lines[end]!)) {
      end += 1
    }
    found.push({ name: match[1]!, body: lines.slice(index, end).join('\n') })
  })
  return found
}

const OWNERSHIP_STEP = 'Worker ownership native contracts'
const OWNERSHIP_COMMAND = 'node scripts/run-terminal-recovery-native-tests.mjs --worker-ownership'
const JOBS = [
  { id: 'platform-e2e-windows', after: 'Windows-only Vitest files' },
  { id: 'macos-platform', after: 'macOS-only Vitest files' },
] as const

// What is wrong with the Worker ownership step in the Windows and macOS jobs of `workflow`. Empty
// when each job runs the ownership contracts unconditionally, after its Vitest step.
function ownershipStepProblems(workflow: string): string[] {
  const problems: string[] = []
  for (const { id, after } of JOBS) {
    const all = steps(jobText(workflow, id))
    const matching = all.filter(step => step.name === OWNERSHIP_STEP)
    if (matching.length !== 1) {
      problems.push(`${id}: expected one "${OWNERSHIP_STEP}" step, found ${matching.length}`)
      continue
    }
    const step = matching[0]!
    if (/^\s+if:/m.test(step.body)) {
      problems.push(`${id}: the ownership step must not have an if: condition`)
    }
    if (/continue-on-error/.test(step.body)) {
      problems.push(`${id}: the ownership step must not have continue-on-error`)
    }
    const run = /^ {8}run: (.+)$/m.exec(step.body)?.[1] ?? ''
    if (run !== OWNERSHIP_COMMAND) {
      problems.push(`${id}: the ownership command is not pinned (got "${run}")`)
    }
    const names = all.map(item => item.name)
    if (names.indexOf(OWNERSHIP_STEP) < names.indexOf(after)) {
      problems.push(`${id}: the ownership step must run after "${after}"`)
    }
  }
  return problems
}

describe('the Worker ownership native contracts in CI', () => {
  it('run in the Windows and macOS jobs, unconditionally and after their Vitest step', () => {
    expect(ownershipStepProblems(realWorkflow)).toEqual([])
  })

  // Each mutation is applied to the real workflow text and must be reported.
  const header = `      - name: ${OWNERSHIP_STEP}\n`
  const runLine = `        run: ${OWNERSHIP_COMMAND}\n`
  const stepBlock = header + runLine
  const mutate = (from: string, to: string) => realWorkflow.replaceAll(from, to)
  it.each([
    ['a missing step', mutate(stepBlock, ''), 'expected one'],
    [
      'if: false on the step',
      mutate(header, `${header}        if: false\n`),
      'must not have an if:',
    ],
    [
      'continue-on-error on the step',
      mutate(header, `${header}        continue-on-error: true\n`),
      'continue-on-error',
    ],
    [
      'a narrowed command',
      mutate(runLine, `${runLine.trimEnd()} -t nothing\n`),
      'the ownership command is not pinned',
    ],
    ['the step renamed', mutate(header, '      - name: Ownership\n'), 'expected one'],
  ])('reports %s', (_name, workflow, expected) => {
    expect(ownershipStepProblems(workflow).join('\n')).toContain(expected)
  })

  it('reports a step moved before the Vitest step', () => {
    const moved = mutate(stepBlock, '').replace(
      '      - name: Windows-only Vitest files\n',
      `${stepBlock}      - name: Windows-only Vitest files\n`,
    )
    expect(ownershipStepProblems(moved).join('\n')).toContain(
      'platform-e2e-windows: the ownership step must run after',
    )
  })
})
