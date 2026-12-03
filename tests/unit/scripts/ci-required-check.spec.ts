// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { REQUIRED_CHECK_NAME } from '../../../scripts/lib/ci-job-classes.mjs'

// The "CI required" ruleset on main requires one check, the PR checks job. It must wait for every
// job a pull request runs and fail unless each one succeeded, or a red job could be merged.
const rootDir = resolve(import.meta.dirname, '../../..')
const ciWorkflow = readFileSync(resolve(rootDir, '.github/workflows/ci.yml'), 'utf8')
const REQUIRED_JOB_ID = 'pr-checks'

function jobIds(workflow: string): string[] {
  const jobs = workflow.slice(workflow.indexOf('\njobs:\n'))
  return [...jobs.matchAll(/^ {2}([a-z0-9-]+):$/gm)].map(match => match[1]!)
}

function jobText(id: string): string {
  const ids = jobIds(ciWorkflow)
  const start = ciWorkflow.indexOf(`\n  ${id}:\n`)
  expect(start, `job ${id}`).toBeGreaterThanOrEqual(0)
  const next = ids[ids.indexOf(id) + 1]
  const end = next ? ciWorkflow.indexOf(`\n  ${next}:\n`, start + 1) : ciWorkflow.length
  return ciWorkflow.slice(start + 1, end)
}

const jobIf = (job: string) => /^ {4}if: (.+)$/m.exec(job)?.[1] ?? null

// A job runs on a pull request unless its condition names another event.
function runsOnPullRequest(job: string): boolean {
  const condition = jobIf(job)
  if (!condition) {
    return true
  }
  if (/github\.event_name == 'pull_request'/.test(condition)) {
    return true
  }
  return !/github\.event_name (?:== 'push'|!= 'pull_request')/.test(condition)
}

// The needs list, on one line or in the multi-line flow form Prettier writes for long lists.
const needsOf = (job: string) =>
  (/^ {4}needs:\s*\[([^\]]*)\]/m.exec(job)?.[1] ?? '')
    .split(',')
    .map(entry => entry.trim())
    .filter(Boolean)

// The step's script, as GitHub runs it: the `run: |` block, unindented.
function verdictScript(): string {
  const job = jobText(REQUIRED_JOB_ID)
  const block = /^ {8}run: \|\n((?: {10}.*\n?|\n)+)/m.exec(job)?.[1]
  expect(block, 'the verdict step runs a script block').toBeTruthy()
  return block!.replace(/^ {10}/gm, '')
}

function verdict(results: Record<string, string>): { code: number; output: string } {
  const needs = Object.fromEntries(
    Object.entries(results).map(([id, result]) => [id, { result, outputs: {} }]),
  )
  try {
    const output = execFileSync('bash', ['-eo', 'pipefail', '-c', verdictScript()], {
      env: { ...process.env, NEEDS: JSON.stringify(needs) },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { code: 0, output }
  } catch (error) {
    const failure = error as { status: number; stdout: string; stderr: string }
    return { code: failure.status, output: `${failure.stdout}${failure.stderr}` }
  }
}

describe('the required PR check', () => {
  it('is named as the ruleset and the capacity classifier expect', () => {
    expect(jobText(REQUIRED_JOB_ID)).toContain(`    name: ${REQUIRED_CHECK_NAME}\n`)
  })

  it('waits for every job a pull request runs, whatever its result', () => {
    const job = jobText(REQUIRED_JOB_ID)
    // always(): a cancelled run must fail the check. A skipped job reports success to a required
    // check, so !cancelled() or success() would let a cancelled run pass.
    expect(jobIf(job)).toBe("github.event_name == 'pull_request' && always()")
    expect(job).not.toMatch(/continue-on-error/)

    const expected = jobIds(ciWorkflow).filter(id => {
      if (id === REQUIRED_JOB_ID) {
        return false
      }
      const text = jobText(id)
      return runsOnPullRequest(text) && !/^ {4}continue-on-error: true$/m.test(text)
    })
    expect(expected.length).toBeGreaterThanOrEqual(6)
    expect(needsOf(job).sort()).toEqual(expected.sort())
  })

  it('passes only when every job succeeded', () => {
    const allGreen = { 'ci-ubuntu': 'success', 'e2e-ubuntu': 'success' }
    expect(verdict(allGreen).code).toBe(0)

    for (const result of ['failure', 'cancelled', 'skipped']) {
      const outcome = verdict({ ...allGreen, 'e2e-ubuntu': result })
      expect(outcome.code, result).not.toBe(0)
      expect(outcome.output).toContain(`e2e-ubuntu: ${result}`)
    }
    expect(verdict({}).code, 'no job at all').not.toBe(0)
  })
})
