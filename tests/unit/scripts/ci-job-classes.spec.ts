// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  NOT_ACQUIRED_MESSAGE,
  REQUIRED_CHECK_NAME,
  annotationCandidates,
  classifyAttempt,
  classifyAttemptFromApi,
  classifyJob,
} from '../../../scripts/lib/ci-job-classes.mjs'

type Job = Record<string, unknown>
type Annotations = Record<string, string[]>
type Fixture = {
  name: string
  run: { id: number; event: string }
  jobs: Job[]
  annotations: Annotations
}

// Attempt 1 of real CI runs: the jobs from the Jobs API (steps cut short on green jobs) and the
// annotations of the jobs that never had a runner, copied from the audit of 2026-11-17 to 12-01.
const fixtures: Fixture[] = JSON.parse(
  readFileSync(new URL('./fixtures/ci-capacity-runs.json', import.meta.url), 'utf8'),
)
const fixture = (name: string) => fixtures.find(entry => entry.name === name)!
const classesOf = (name: string) => {
  const { jobs, annotations } = fixture(name)
  const result = classifyAttempt(jobs, annotations)
  return {
    result,
    byName: Object.fromEntries(result.jobs.map(job => [job.name, job.class])) as Record<
      string,
      string
    >,
  }
}

const NOT_ACQUIRED = `The job was ${NOT_ACQUIRED_MESSAGE} of type hosted even after multiple attempts`
const minutes = (count: number) => new Date(Date.UTC(2026, 11, 1, 12, count)).toISOString()
const lost = (overrides: Job = {}): Job => ({
  id: 1,
  name: 'ci-macos (1)',
  status: 'completed',
  conclusion: 'cancelled',
  runner_name: '',
  steps: [],
  created_at: minutes(0),
  completed_at: minutes(15),
  ...overrides,
})

describe('classifyJob', () => {
  it('classifies a job without a runner or steps that carries the annotation as unacquired', () => {
    expect(classifyJob(lost(), [NOT_ACQUIRED])).toMatchObject({
      class: 'unacquired',
      rule: 'annotation',
    })
  })

  it('never classifies a job that has steps as unacquired, whatever its annotation says', () => {
    const job = lost({ steps: [{ name: 'Set up job', conclusion: 'success' }] })
    expect(classifyJob(job, [NOT_ACQUIRED])?.class).not.toBe('unacquired')
    expect(classifyJob(job, null)?.class).not.toBe('unacquired')
  })

  it('never classifies a job that got a runner as unacquired', () => {
    expect(classifyJob(lost({ runner_name: 'GitHub Actions 1' }), [NOT_ACQUIRED])?.class).toBe(
      'superseded',
    )
  })

  it('does not trust a lost job whose readable annotation does not say it was not acquired', () => {
    const concurrency =
      'Canceling since a higher priority waiting request for CI-refs/pull/1 exists'
    expect(classifyJob(lost(), [concurrency])).toMatchObject({ class: 'superseded' })
  })

  describe('when the annotation cannot be read', () => {
    // Only the annotation text decides. A job a person cancelled while it was queued looks the
    // same without it, so an unreadable annotation is unknown, however long the job waited.
    it.each([0.2, 3, 9, 10, 15, 22, 60])(
      'is unknown, never unacquired, after a cancel at %d minutes',
      after => {
        const completed = new Date(Date.parse(minutes(0)) + after * 60_000).toISOString()
        expect(classifyJob(lost({ completed_at: completed }), null)).toMatchObject({
          class: 'unknown',
          rule: 'unreadable',
        })
      },
    )

    it('is still not unacquired for a job that has steps or a runner', () => {
      expect(classifyJob(lost({ steps: [{ name: 'a' }] }), null)?.class).toBe('superseded')
      expect(classifyJob(lost({ runner_name: 'GitHub Actions 1' }), null)?.class).toBe('superseded')
    })
  })

  it.each([
    ['failure', 'failed'],
    ['timed_out', 'failed'],
    ['cancelled', 'superseded'],
    ['skipped', 'skipped'],
  ])('maps the conclusion %s of a job that ran to %s', (conclusion, expected) => {
    const job = lost({ conclusion, runner_name: 'GitHub Actions 1', steps: [{ name: 'a' }] })
    expect(classifyJob(job, [])?.class).toBe(expected)
  })

  it('counts a neutral conclusion as green', () => {
    expect(classifyJob(lost({ conclusion: 'neutral', runner_name: 'x' }), [])).toBeNull()
  })

  it('leaves green jobs and jobs that have not finished out', () => {
    expect(classifyJob(lost({ conclusion: 'success', runner_name: 'x' }), [])).toBeNull()
    expect(classifyJob(lost({ status: 'in_progress', conclusion: null }), [])).toBeNull()
  })

  it('treats a failure without a runner as failed, not as a lost job', () => {
    expect(classifyJob(lost({ conclusion: 'failure' }), [NOT_ACQUIRED])?.class).toBe('failed')
  })

  // The required PR check only reports the jobs it waits for: its failure is never a cause.
  it('classifies the required PR check as derived, whatever its conclusion', () => {
    for (const conclusion of ['failure', 'cancelled']) {
      const job = lost({ name: REQUIRED_CHECK_NAME, conclusion, runner_name: 'x', steps: [{}] })
      expect(classifyJob(job, [])?.class, conclusion).toBe('derived')
    }
  })
})

describe('classifyAttempt with the required PR check', () => {
  const required = lost({
    id: 9,
    name: REQUIRED_CHECK_NAME,
    conclusion: 'failure',
    runner_name: 'GitHub Actions 9',
    steps: [{ name: 'Require every pull request job to succeed', conclusion: 'failure' }],
  })

  it('keeps an attempt capacity-only when the check failed because a shard was never acquired', () => {
    const result = classifyAttempt([lost(), required], { 1: [NOT_ACQUIRED] })
    expect(result.capacityOnly).toBe(true)
  })

  it('does not make an attempt capacity-only on its own', () => {
    expect(classifyAttempt([required], {}).capacityOnly).toBe(false)
  })

  it('does not hide a real failure next to a lost shard', () => {
    const failed = lost({ id: 2, name: 'ci-ubuntu', conclusion: 'failure', runner_name: 'y' })
    expect(classifyAttempt([lost(), failed, required], { 1: [NOT_ACQUIRED] }).capacityOnly).toBe(
      false,
    )
  })
})

describe('classifyAttempt on the jobs of real runs', () => {
  it('finds the capacity-only main run of #855: three macOS shards never acquired', () => {
    const { result, byName } = classesOf('capacity-only-855')
    expect(byName).toEqual({
      'ci-macos (1)': 'unacquired',
      'ci-macos (2)': 'unacquired',
      'ci-macos (3)': 'unacquired',
    })
    expect(result.capacityOnly).toBe(true)
    expect(result.jobs.every(job => job.rule === 'annotation')).toBe(true)
  })

  it('finds the capacity-only main run of #854', () => {
    const { result, byName } = classesOf('capacity-only-854')
    expect(byName).toEqual({ 'ci-macos (1)': 'unacquired' })
    expect(result.capacityOnly).toBe(true)
  })

  it('finds the run of #832 capacity-only when both kinds of macOS job were lost', () => {
    const { result, byName } = classesOf('capacity-only-832-two-kinds')
    expect(Object.values(byName)).toEqual(['unacquired', 'unacquired'])
    expect(result.capacityOnly).toBe(true)
  })

  it('does not call run 46655082753 capacity-only: a unit test failed next to the lost shard', () => {
    const { result, byName } = classesOf('mixed-851-flaky-unit-test')
    expect(byName).toEqual({ 'ci-macos (1)': 'unacquired', 'ci-ubuntu': 'failed' })
    expect(result.capacityOnly).toBe(false)
  })

  it('does not call run 46665269591 capacity-only: #698 failed the Windows job beside it', () => {
    const { result, byName } = classesOf('pr-698-plus-capacity')
    expect(byName['platform-e2e-windows']).toBe('failed')
    expect(byName['macOS platform (Worker CLI contracts, macOS-only and core E2E)']).toBe(
      'unacquired',
    )
    expect(result.capacityOnly).toBe(false)
  })

  it('counts the jobs a pull request run skips by its own condition as skipped, never as a failure', () => {
    const { byName } = classesOf('pr-698-plus-capacity')
    expect(byName['ci-macos']).toBe('skipped')
    expect(byName['main-status']).toBe('skipped')
  })

  it('classifies the jobs of a run superseded by a newer push as superseded', () => {
    const { result, byName } = classesOf('pr-superseded')
    expect(byName['ci-ubuntu']).toBe('superseded')
    expect(Object.values(byName)).not.toContain('unacquired')
    expect(result.capacityOnly).toBe(false)
  })

  it('does not need the jobs of attempt 2 to read attempt 1', () => {
    const { jobs } = fixture('capacity-only-855')
    expect(jobs.every(job => job.run_attempt === 1)).toBe(true)
  })

  it('is not capacity-only when nothing is lost, and not when nothing is red', () => {
    const green = [lost({ conclusion: 'success', runner_name: 'x', steps: [{ name: 'a' }] })]
    expect(classifyAttempt(green, {}).capacityOnly).toBe(false)
    expect(classifyAttempt([], {}).capacityOnly).toBe(false)
  })

  it('stays capacity-only when a skipped job sits beside the unacquired one', () => {
    const jobs = [
      lost({ id: 1 }),
      lost({
        id: 2,
        name: 'e2e-duration-summary',
        conclusion: 'skipped',
        completed_at: minutes(0),
      }),
    ]
    const result = classifyAttempt(jobs, { 1: [NOT_ACQUIRED] })
    expect(result.jobs.map(job => job.class)).toEqual(['unacquired', 'skipped'])
    expect(result.capacityOnly).toBe(true)
  })

  it('is not capacity-only when one lost job is unknown, even beside an unacquired one', () => {
    const jobs = [lost({ id: 1 }), lost({ id: 2, name: 'ci-macos (2)' })]
    const result = classifyAttempt(jobs, { 1: [NOT_ACQUIRED] })
    expect(result.jobs.map(job => job.class)).toEqual(['unacquired', 'unknown'])
    expect(result.capacityOnly).toBe(false)
  })

  it('is not capacity-only when a cancelled job beside the lost one was superseded', () => {
    const jobs = [
      lost({ id: 1 }),
      lost({ id: 2, name: 'ci-ubuntu', runner_name: 'GitHub Actions 2', steps: [{ name: 'a' }] }),
    ]
    expect(classifyAttempt(jobs, { 1: [NOT_ACQUIRED] }).capacityOnly).toBe(false)
  })
})

describe('classifyAttemptFromApi', () => {
  const call =
    (answers: Record<string, unknown>, seen: string[] = []) =>
    async (method: string, path: string) => {
      seen.push(`${method} ${path}`)
      if (!(path in answers)) {
        throw new Error(`no answer for ${path}`)
      }
      return answers[path]
    }

  it('reads the annotations of the lost jobs only', async () => {
    const seen: string[] = []
    const { jobs, annotations } = fixture('mixed-851-flaky-unit-test')
    const answers = Object.fromEntries(
      Object.entries(annotations).map(([id, messages]) => [
        `/repos/acme/app/check-runs/${id}/annotations`,
        messages.map(message => ({ message })),
      ]),
    )
    const result = await classifyAttemptFromApi({
      call: call(answers, seen),
      repo: '/repos/acme/app',
      jobs,
    })
    expect(result.capacityOnly).toBe(false)
    expect(seen).toEqual([`GET /repos/acme/app/check-runs/142669247733/annotations`])
    expect(annotationCandidates(jobs).map(job => job.id)).toEqual([142669247733])
  })

  it('calls every lost job unknown, and the attempt not capacity-only, when the annotations cannot be read', async () => {
    const { jobs } = fixture('capacity-only-855')
    const result = await classifyAttemptFromApi({ call: call({}), repo: '/repos/acme/app', jobs })
    expect(result.capacityOnly).toBe(false)
    expect(result.jobs.map(job => job.class)).toEqual(Array(3).fill('unknown'))
  })

  it('does not re-run a job a person cancelled in the queue when the annotations return 403', async () => {
    const person = lost({ id: 7, completed_at: minutes(16) })
    const refused = async () => {
      throw new Error('GET failed with 403')
    }
    const result = await classifyAttemptFromApi({
      call: refused,
      repo: '/repos/acme/app',
      jobs: [person],
    })
    expect(result.capacityOnly).toBe(false)
    expect(result.jobs[0]?.class).toBe('unknown')
  })

  it('reads the annotations of a cancelled lost job only, not of a failed one without a runner', async () => {
    const seen: string[] = []
    const jobs = [lost({ id: 1 }), lost({ id: 2, conclusion: 'failure' })]
    await classifyAttemptFromApi({
      call: call({ '/repos/acme/app/check-runs/1/annotations': [] }, seen),
      repo: '/repos/acme/app',
      jobs,
    })
    expect(seen).toEqual(['GET /repos/acme/app/check-runs/1/annotations'])
  })

  it('takes an empty answer for readable annotations that say nothing', async () => {
    const result = await classifyAttemptFromApi({
      call: async () => null,
      repo: '/repos/acme/app',
      jobs: [lost({ id: 1 })],
    })
    expect(result.jobs[0]?.class).toBe('superseded')
  })
})
