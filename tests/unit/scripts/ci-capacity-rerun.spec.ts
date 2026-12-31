// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { classifyAttempt } from '../../../scripts/lib/ci-job-classes.mjs'
import {
  decideRerun,
  dryRunFrom,
  MAX_RERUN_ATTEMPT,
  runCapacityRerun,
} from '../../../scripts/lib/ci-capacity-rerun.mjs'

type Job = Record<string, unknown>
type Fixture = {
  name: string
  run: Record<string, unknown>
  jobs: Job[]
  annotations: Record<string, string[]>
}
const fixtures: Fixture[] = JSON.parse(
  readFileSync(new URL('./fixtures/ci-capacity-runs.json', import.meta.url), 'utf8'),
)
const fixture = (name: string) => fixtures.find(entry => entry.name === name)!
const classify = (name: string) => {
  const { jobs, annotations } = fixture(name)
  return classifyAttempt(jobs, annotations)
}

const SHA = 'a'.repeat(40)
const pushRun = (overrides: Record<string, unknown> = {}) => ({
  status: 'completed',
  conclusion: 'failure',
  run_attempt: 1,
  event: 'push',
  head_sha: SHA,
  head_branch: 'main',
  ...overrides,
})
const pullRun = (overrides: Record<string, unknown> = {}) =>
  pushRun({ event: 'pull_request', head_branch: 'feature', ...overrides })
const capacityOnly = classify('capacity-only-855')
const mixed = classify('mixed-851-flaky-unit-test')
const onTip = { mainTip: SHA }
const openPull = { pulls: [{ number: 7, state: 'open', head_sha: SHA }] }

function decide(overrides: Partial<Parameters<typeof decideRerun>[0]> = {}) {
  return decideRerun({
    run: pushRun(),
    latestAttempt: 1,
    classification: capacityOnly,
    current: onTip,
    ...overrides,
  })
}

describe('decideRerun', () => {
  it('re-runs a capacity-only first attempt of the push run that is still the tip of main', () => {
    expect(decide()).toMatchObject({ rerun: true, stoppedBy: null })
  })

  // A re-run macOS job misses a runner too, so one re-run left main unverified for days.
  it.each([1, 2, 3, 4, 5, 6])('re-runs a capacity-only attempt %i', attempt => {
    expect(
      decide({ run: pushRun({ run_attempt: attempt }), latestAttempt: attempt }),
    ).toMatchObject({
      rerun: true,
      stoppedBy: null,
    })
  })

  it('stops for good after the last attempt that may be re-run, so a shortage cannot loop', () => {
    expect(MAX_RERUN_ATTEMPT).toBe(6)
    for (const attempt of [7, 8, 50]) {
      expect(
        decide({ run: pushRun({ run_attempt: attempt }), latestAttempt: attempt }),
      ).toMatchObject({ rerun: false, stoppedBy: 'attempts-left' })
    }
  })

  it('re-runs a capacity-only pull request run whose pull request is open at the same head', () => {
    expect(decide({ run: pullRun(), current: openPull }).rerun).toBe(true)
  })

  it.each([
    ['the run succeeded', { run: pushRun({ conclusion: 'success' }) }, 'not-successful'],
    ['the run has not completed', { run: pushRun({ status: 'in_progress' }) }, 'completed'],
    [
      'the run waits for approval',
      { run: pushRun({ conclusion: 'action_required' }) },
      'not-action-required',
    ],
    ['it is attempt 7', { run: pushRun({ run_attempt: 7 }), latestAttempt: 7 }, 'attempts-left'],
    [
      'a job really failed on a later attempt',
      { run: pushRun({ run_attempt: 3 }), latestAttempt: 3, classification: mixed },
      'capacity-only',
    ],
    [
      'main has moved on since a later attempt',
      {
        run: pushRun({ run_attempt: 3 }),
        latestAttempt: 3,
        current: { mainTip: 'b'.repeat(40) },
      },
      'still-current',
    ],
    ['a newer attempt exists', { latestAttempt: 2 }, 'no-newer-attempt'],
    ['a job really failed', { classification: mixed }, 'capacity-only'],
    [
      'the attempt was superseded by a newer push',
      { classification: classify('pr-superseded') },
      'capacity-only',
    ],
    ['the attempt lost nothing', { classification: classifyAttempt([], {}) }, 'capacity-only'],
    [
      'the run is a manual dispatch',
      { run: pushRun({ event: 'workflow_dispatch' }) },
      'covered-event',
    ],
    ['the run is a scheduled one', { run: pushRun({ event: 'schedule' }) }, 'covered-event'],
    ['main has moved on', { current: { mainTip: 'b'.repeat(40) } }, 'still-current'],
    ['the push run is not on main', { run: pushRun({ head_branch: 'other' }) }, 'covered-event'],
    [
      'the pull request head moved',
      {
        run: pullRun(),
        current: { pulls: [{ number: 7, state: 'open', head_sha: 'b'.repeat(40) }] },
      },
      'still-current',
    ],
    [
      'the pull request is closed',
      { run: pullRun(), current: { pulls: [{ number: 7, state: 'closed', head_sha: SHA }] } },
      'still-current',
    ],
    [
      'no open pull request has the head',
      { run: pullRun(), current: { pulls: [] } },
      'still-current',
    ],
  ])('does nothing when %s', (_name, overrides, code) => {
    const decision = decide(overrides as Partial<Parameters<typeof decideRerun>[0]>)
    expect(decision.rerun).toBe(false)
    expect(decision.stoppedBy).toBe(code)
    expect(decision.text).toContain(code)
  })

  it('names the first condition that stops it, and still lists the others', () => {
    const decision = decide({
      run: pushRun({ run_attempt: 7 }),
      latestAttempt: 7,
      classification: mixed,
    })
    expect(decision.stoppedBy).toBe('attempts-left')
    expect(
      decision.conditions.filter(condition => condition.ok === false).map(c => c.code),
    ).toEqual(['attempts-left', 'capacity-only'])
  })

  it('lets a replay ignore the conditions that only age changes', () => {
    const decision = decide({
      latestAttempt: 2,
      current: { mainTip: 'b'.repeat(40) },
      ignore: ['no-newer-attempt', 'still-current'],
    })
    expect(decision.rerun).toBe(true)
    expect(decision.text).toContain('still-current')
    expect(
      decide({ classification: mixed, ignore: ['no-newer-attempt', 'still-current'] }).rerun,
    ).toBe(false)
  })
})

type Responses = Record<string, unknown>
function fakeApi(responses: Responses) {
  const calls: string[] = []
  const fetchImpl = async (url: string, init: { method?: string } = {}) => {
    const key = `${init.method ?? 'GET'} ${new URL(url).pathname}`
    calls.push(key)
    if (!(key in responses)) {
      return { ok: false, status: 404, json: async () => ({ message: `no answer for ${key}` }) }
    }
    const answer = responses[key] as { refuse?: number } | undefined
    if (answer && typeof answer === 'object' && answer.refuse) {
      return { ok: false, status: answer.refuse, json: async () => ({}) }
    }
    return { ok: true, status: 200, json: async () => answer }
  }
  return { calls, fetchImpl }
}

const RUN = '/repos/acme/app/actions/runs/42'
function responsesFor(
  name: string,
  extra: Responses = {},
  run: Record<string, unknown> = {},
): Responses {
  const { jobs, annotations } = fixture(name)
  const base: Responses = {
    [`GET ${RUN}`]: {
      id: 42,
      status: 'completed',
      conclusion: 'failure',
      run_attempt: 1,
      event: 'push',
      head_sha: SHA,
      head_branch: 'main',
      head_repository: { owner: { login: 'acme' } },
      ...run,
    },
    [`GET ${RUN}/attempts/1/jobs`]: { jobs },
    'GET /repos/acme/app/branches/main': { commit: { sha: SHA } },
    [`POST ${RUN}/rerun-failed-jobs`]: {},
  }
  for (const [id, messages] of Object.entries(annotations)) {
    base[`GET /repos/acme/app/check-runs/${id}/annotations`] = messages.map(message => ({
      message,
    }))
  }
  return { ...base, ...extra }
}

const env = { GITHUB_REPOSITORY: 'acme/app', GITHUB_TOKEN: 't', RUN_ID: '42' }
async function rerun(responses: Responses, extra: Record<string, unknown> = {}) {
  const api = fakeApi(responses)
  const summaries: string[] = []
  const logs: string[] = []
  const result = await runCapacityRerun({
    fetchImpl: api.fetchImpl,
    env,
    log: (line: string) => logs.push(line),
    writeSummary: (text: string) => summaries.push(text),
    sleep: async () => {},
    ...extra,
  })
  const posts = api.calls.filter(call => call.startsWith('POST'))
  return { result, posts, summary: summaries.join(''), logs: logs.join('\n'), calls: api.calls }
}

describe('runCapacityRerun', () => {
  it('requests the re-run of the failed jobs of a capacity-only push run', async () => {
    const { result, posts, summary } = await rerun(responsesFor('capacity-only-855'))
    expect(posts).toEqual([`POST ${RUN}/rerun-failed-jobs`])
    expect(result).toMatchObject({ ok: true, requested: true })
    expect(summary).toContain('re-run')
  })

  it('writes nothing in a dry run, and says it would re-run', async () => {
    const { result, posts, summary } = await rerun(responsesFor('capacity-only-855'), {
      dryRun: true,
    })
    expect(posts).toEqual([])
    expect(result).toMatchObject({ ok: true, requested: false })
    expect(summary).toContain('dry run')
    expect(summary).toContain('would')
  })

  it('does not re-run when a job really failed, and says which condition stopped it', async () => {
    const { posts, summary, result } = await rerun(responsesFor('mixed-851-flaky-unit-test'))
    expect(posts).toEqual([])
    expect(result.decision.stoppedBy).toBe('capacity-only')
    expect(summary).toContain('capacity-only')
  })

  it('re-runs attempt 2, and judges it by its own jobs', async () => {
    const { jobs } = fixture('capacity-only-855')
    const { posts, calls } = await rerun(
      responsesFor(
        'capacity-only-855',
        { [`GET ${RUN}/attempts/2/jobs`]: { jobs } },
        { run_attempt: 2 },
      ),
    )
    expect(posts).toEqual([`POST ${RUN}/rerun-failed-jobs`])
    expect(calls).not.toContain(`GET ${RUN}/attempts/1/jobs`)
  })

  it('does not re-run a job that really failed on attempt 2', async () => {
    const { posts, result } = await rerun(
      responsesFor(
        'mixed-851-flaky-unit-test',
        { [`GET ${RUN}/attempts/2/jobs`]: { jobs: fixture('mixed-851-flaky-unit-test').jobs } },
        { run_attempt: 2 },
      ),
    )
    expect(posts).toEqual([])
    expect(result.decision.stoppedBy).toBe('capacity-only')
  })

  it('does not re-run attempt 7 of a run', async () => {
    const { posts, result } = await rerun(responsesFor('capacity-only-855', {}, { run_attempt: 7 }))
    expect(posts).toEqual([])
    expect(result.decision.stoppedBy).toBe('attempts-left')
  })

  it('does not re-run a run whose head is no longer the tip of main', async () => {
    const { posts, summary } = await rerun(
      responsesFor('capacity-only-855', {
        'GET /repos/acme/app/branches/main': { commit: { sha: 'b'.repeat(40) } },
      }),
    )
    expect(posts).toEqual([])
    expect(summary).toContain('still-current')
  })

  it('does not re-run a successful run, and reads nothing more than the run', async () => {
    const { posts, calls } = await rerun(
      responsesFor('capacity-only-855', {}, { conclusion: 'success' }),
    )
    expect(posts).toEqual([])
    expect(calls).toEqual([`GET ${RUN}`])
  })

  it('does not re-run a run that is waiting for approval', async () => {
    const { posts, result } = await rerun(
      responsesFor('capacity-only-855', {}, { conclusion: 'action_required' }),
    )
    expect(posts).toEqual([])
    expect(result.decision.stoppedBy).toBe('not-action-required')
  })

  it('finds the pull request of a fork through the head filter and checks its head', async () => {
    const forkRun = {
      event: 'pull_request',
      head_branch: 'feature',
      head_repository: { owner: { login: 'fork-owner' } },
    }
    const responses = responsesFor('capacity-only-855', {}, forkRun)
    const seen: string[] = []
    const api = fakeApi({
      ...responses,
      'GET /repos/acme/app/pulls': [{ number: 7, state: 'open', head: { sha: SHA } }],
    })
    const result = await runCapacityRerun({
      fetchImpl: async (url: string, init: { method?: string }) => {
        seen.push(url)
        return api.fetchImpl(url, init)
      },
      env,
      log: () => {},
      writeSummary: () => {},
      sleep: async () => {},
    })
    expect(result.requested).toBe(true)
    const pulls = new URL(seen.find(url => url.includes('/pulls'))!)
    expect(pulls.searchParams.get('state')).toBe('open')
    expect(pulls.searchParams.get('head')).toBe('fork-owner:feature')
  })

  it('reports loudly, and does not throw, when the re-run is refused', async () => {
    const { result, logs } = await rerun(
      responsesFor('capacity-only-855', { [`POST ${RUN}/rerun-failed-jobs`]: { refuse: 403 } }),
    )
    expect(result.ok).toBe(false)
    expect(logs).toContain('::error::')
  })

  it('does not re-run when the annotations of the lost job cannot be read (403)', async () => {
    const responses = responsesFor('capacity-only-855')
    for (const key of Object.keys(responses)) {
      if (key.includes('/annotations')) {
        responses[key] = { refuse: 403 }
      }
    }
    const { posts, result } = await rerun(responses)
    expect(posts).toEqual([])
    expect(result.decision.stoppedBy).toBe('capacity-only')
  })

  it('does not re-run a person-cancelled job that waited 16 minutes when its annotations cannot be read', async () => {
    const job = {
      id: 7,
      name: 'ci-macos (1)',
      status: 'completed',
      conclusion: 'cancelled',
      runner_name: '',
      steps: [],
      created_at: '2026-12-01T12:00:00Z',
      completed_at: '2026-12-01T12:16:00Z',
    }
    const { posts } = await rerun(
      responsesFor('capacity-only-855', {
        [`GET ${RUN}/attempts/1/jobs`]: { jobs: [job] },
        'GET /repos/acme/app/check-runs/7/annotations': { refuse: 403 },
      }),
    )
    expect(posts).toEqual([])
  })

  it('does not re-run when the attempt has no jobs in the answer', async () => {
    const { posts, result } = await rerun(
      responsesFor('capacity-only-855', {
        [`GET ${RUN}/attempts/1/jobs`]: {},
        // Whatever a job read in place of the missing ones would find lost.
        'GET /repos/acme/app/check-runs/1/annotations': [{ message: 'not acquired by Runner' }],
      }),
    )
    expect(posts).toEqual([])
    expect(result.decision.stoppedBy).toBe('capacity-only')
  })

  it('reads the run and nothing else once no attempt is left', async () => {
    const { calls } = await rerun(responsesFor('capacity-only-855', {}, { run_attempt: 7 }))
    expect(calls).toEqual([`GET ${RUN}`])
  })

  it('does not send the re-run again when the first request fails', async () => {
    const { posts, result } = await rerun(
      responsesFor('capacity-only-855', { [`POST ${RUN}/rerun-failed-jobs`]: { refuse: 503 } }),
    )
    expect(posts).toEqual([`POST ${RUN}/rerun-failed-jobs`])
    expect(result.ok).toBe(false)
  })

  it('states what it did: a refused re-run is not reported as requested', async () => {
    const { summary, result } = await rerun(
      responsesFor('capacity-only-855', { [`POST ${RUN}/rerun-failed-jobs`]: { refuse: 403 } }),
    )
    expect(result.requested).toBe(false)
    expect(summary).not.toContain('re-run requested')
    expect(summary).toContain('failed')
  })

  it.each(['', 'abc', '12a', '12/../34', '1 2', '-5', '12\n'])(
    'stops on the run id %j before any API call',
    async id => {
      const api = fakeApi({})
      const logs: string[] = []
      const result = await runCapacityRerun({
        fetchImpl: api.fetchImpl,
        env: { ...env, RUN_ID: id },
        log: (line: string) => logs.push(line),
        writeSummary: () => {},
        sleep: async () => {},
      })
      expect(result.ok).toBe(false)
      expect(api.calls).toEqual([])
      expect(logs.join('\n')).toContain('run id')
    },
  )

  it('keeps a branch name with # and & whole in the pull request lookup', async () => {
    const forkRun = {
      event: 'pull_request',
      head_branch: 'fix/a&b#c',
      head_repository: { owner: { login: 'fork-owner' } },
    }
    const seen: string[] = []
    const api = fakeApi({
      ...responsesFor('capacity-only-855', {}, forkRun),
      'GET /repos/acme/app/pulls': [{ number: 7, state: 'open', head: { sha: SHA } }],
    })
    await runCapacityRerun({
      fetchImpl: async (url: string, init: { method?: string }) => {
        seen.push(url)
        return api.fetchImpl(url, init)
      },
      env,
      log: () => {},
      writeSummary: () => {},
      sleep: async () => {},
    })
    const pulls = seen.find(url => url.includes('/pulls'))!
    expect(pulls).toContain('head=fork-owner%3Afix%2Fa%26b%23c')
    expect(new URL(pulls).searchParams.get('head')).toBe('fork-owner:fix/a&b#c')
  })

  it('replays an old attempt: reports staleness but would re-run', async () => {
    const { result, summary } = await rerun(
      responsesFor(
        'capacity-only-855',
        {
          'GET /repos/acme/app/branches/main': { commit: { sha: 'b'.repeat(40) } },
          [`GET ${RUN}/attempts/1`]: {
            id: 42,
            status: 'completed',
            conclusion: 'failure',
            run_attempt: 1,
            event: 'push',
            head_sha: SHA,
            head_branch: 'main',
          },
        },
        { run_attempt: 2, conclusion: 'success' },
      ),
      { dryRun: true, replay: true },
    )
    expect(result.decision.rerun).toBe(true)
    expect(result.requested).toBe(false)
    expect(summary).toContain('replay')
  })
})

describe('dryRunFrom', () => {
  it('is a real run only when DRY_RUN is exactly false', () => {
    expect(dryRunFrom({ DRY_RUN: 'false' })).toBe(false)
    expect(dryRunFrom({ DRY_RUN: 'true' })).toBe(true)
  })

  it.each([undefined, '', 'False', '0', 'no'])('is a dry run when DRY_RUN is %j', value => {
    expect(dryRunFrom({ DRY_RUN: value })).toBe(true)
    expect(dryRunFrom({})).toBe(true)
  })
})
