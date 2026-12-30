import { classifyAttemptFromApi } from './ci-job-classes.mjs'
import { createApi, defaultSleep } from './github-api.mjs'

const MAIN_BRANCH = 'main'

// The last attempt of a run that may be re-run. A re-run macOS job misses a runner as well (7 of
// 30 in 2026-12), so one re-run left main unverified for days, while a cap keeps a permanent
// shortage from looping. A lost job is cancelled only after about 15 minutes, which spaces them.
export const MAX_RERUN_ATTEMPT = 6

// The workflow passes DRY_RUN; anything but exactly 'false' is a dry run, so a missing variable
// never re-runs.
export const dryRunFrom = env => env.DRY_RUN !== 'false'

// What the decision would be for this very run (main-status asks while the run is still in
// progress, so it takes the run as completed with a failure). Null when main's tip cannot be read.
export async function predictRerun({ call, repo, run, classification }) {
  const predicted = {
    status: 'completed',
    conclusion: 'failure',
    run_attempt: run.attempt,
    event: 'push',
    head_sha: run.sha,
    head_branch: MAIN_BRANCH,
  }
  try {
    const current = await readCurrent(call, repo, predicted)
    return decideRerun({ run: predicted, latestAttempt: run.attempt, classification, current })
  } catch {
    return null
  }
}

// The conditions for an automatic re-run, in the order they are checked. Each is { code, ok,
// detail }; `ok` is null when it was not looked at. The re-run happens only when all of them hold,
// so a real failure of a job is never re-run, and a flake still reaches the ci-red issue.
//
// run: the attempt under decision, as the Runs API gives it. latestAttempt: the newest attempt of
// that run. classification: classifyAttempt's result. current: what the API says about the head
// of the run, { mainTip } for a push run and { pulls: [{ number, state, head_sha }] } for a pull
// request run, or undefined when it was not read. ignore: codes that only the age of a run
// changes, which a replay of an old attempt does not count.
export function decideRerun({ run, latestAttempt, classification, current, ignore = [] }) {
  const covered =
    (run.event === 'push' && run.head_branch === MAIN_BRANCH) || run.event === 'pull_request'
  const conditions = [
    { code: 'completed', ok: run.status === 'completed', detail: `status ${run.status}` },
    {
      code: 'not-successful',
      ok: run.conclusion !== 'success',
      detail: `conclusion ${run.conclusion}`,
    },
    {
      code: 'not-action-required',
      ok: run.conclusion !== 'action_required',
      detail: `conclusion ${run.conclusion}`,
    },
    {
      code: 'attempts-left',
      ok: run.run_attempt <= MAX_RERUN_ATTEMPT,
      detail: `attempt ${run.run_attempt}, up to ${MAX_RERUN_ATTEMPT} may be re-run`,
    },
    {
      code: 'no-newer-attempt',
      ok: latestAttempt === run.run_attempt,
      detail: `the newest attempt is ${latestAttempt}`,
    },
    { code: 'covered-event', ok: covered, detail: `${run.event} on ${run.head_branch}` },
    {
      code: 'capacity-only',
      ok: classification.capacityOnly,
      detail:
        classification.jobs.map(job => `${job.name}: ${job.class}`).join(', ') || 'no job lost',
    },
    stillCurrent(run, current),
  ]
  const counted = conditions.filter(condition => !ignore.includes(condition.code))
  const stopped = counted.find(condition => condition.ok === false)
  const lines = conditions.map(condition => {
    const state = condition.ok === null ? 'not read' : condition.ok ? 'yes' : 'NO'
    const note = ignore.includes(condition.code) ? ' (replay: not counted)' : ''
    return `- ${condition.code}: ${state} (${condition.detail})${note}`
  })
  const verdict = stopped
    ? `No re-run: stopped by ${stopped.code}.`
    : 'Every condition holds: the failed jobs are re-run.'
  return {
    rerun: !stopped,
    stoppedBy: stopped?.code ?? null,
    conditions,
    text: [verdict, '', ...lines].join('\n'),
  }
}

function stillCurrent(run, current) {
  const code = 'still-current'
  if (!current) {
    return { code, ok: null, detail: 'not read' }
  }
  if (run.event === 'push') {
    return { code, ok: current.mainTip === run.head_sha, detail: `main is at ${current.mainTip}` }
  }
  const pull = (current.pulls ?? []).find(
    entry => entry.state === 'open' && entry.head_sha === run.head_sha,
  )
  return {
    code,
    ok: Boolean(pull),
    detail: pull
      ? `pull request ${pull.number} is open at the head of the run`
      : 'no open pull request has the head of the run',
  }
}

// Reads the run, decides and, unless this is a dry run, asks GitHub to re-run the failed jobs.
// Never throws for an API failure: the result says `ok: false` and the failure is an error
// annotation, so a refused re-run is visible in the workflow run.
// replay: judge attempt 1 of a run that has been re-run since, ignoring how old it is.
export async function runCapacityRerun({
  fetchImpl,
  env,
  dryRun = false,
  replay = false,
  log = line => process.stdout.write(`${line}\n`),
  writeSummary = () => {},
  sleep = defaultSleep,
}) {
  if (!/^\d+$/.test(env.RUN_ID ?? '')) {
    const text = `The run id must be all digits (got ${JSON.stringify(env.RUN_ID ?? null)}); nothing was read.`
    log(`::error::${text}`)
    writeSummary(`## CI capacity re-run\n\n${text}\n`)
    return { ok: false, decision: null, requested: false }
  }
  const repo = `/repos/${env.GITHUB_REPOSITORY}`
  const runPath = `${repo}/actions/runs/${env.RUN_ID}`
  const call = createApi({
    fetchImpl,
    apiUrl: env.GITHUB_API_URL ?? 'https://api.github.com',
    token: env.GITHUB_TOKEN,
    sleep,
  })
  const title = `## CI capacity re-run: run ${env.RUN_ID}${dryRun ? ' (dry run)' : ''}${replay ? ' (replay of attempt 1)' : ''}\n\n`
  let decision = null
  let requested = false
  try {
    const latest = await call('GET', runPath)
    const attempt = replay ? 1 : latest.run_attempt
    const run =
      attempt === latest.run_attempt ? latest : await call('GET', `${runPath}/attempts/${attempt}`)
    const ignore = replay ? ['no-newer-attempt', 'still-current'] : []
    const decideWith = (classification, current) =>
      decideRerun({ run, latestAttempt: latest.run_attempt, classification, current, ignore })
    const empty = { capacityOnly: false, jobs: [] }

    decision = decideWith(empty)
    const early = [
      'completed',
      'not-successful',
      'not-action-required',
      'attempts-left',
      'covered-event',
    ]
    if (
      !decision.conditions.some(
        condition => early.includes(condition.code) && condition.ok === false,
      )
    ) {
      const jobs =
        (await call('GET', `${runPath}/attempts/${attempt}/jobs?per_page=100`)).jobs ?? []
      const classification = await classifyAttemptFromApi({ call, repo, jobs })
      decision = decideWith(classification)
      if (decision.conditions.find(condition => condition.code === 'capacity-only').ok) {
        decision = decideWith(classification, await readCurrent(call, repo, run))
      }
    }
    log(decision.text)
    if (decision.rerun && !dryRun) {
      await call('POST', `${runPath}/rerun-failed-jobs`)
      requested = true
    }
    // Written after the request, so that the summary states what was done.
    const verb = !decision.rerun ? 'did not re-run' : dryRun ? 'would re-run' : 're-run requested'
    writeSummary(`${title}${decision.text}\n\nResult: ${verb}.\n`)
  } catch (error) {
    const text = `The capacity re-run of run ${env.RUN_ID} failed: ${error.message}`
    log(`::error::${text}`)
    writeSummary(`${title}${text}\n`)
    return { ok: false, decision, requested }
  }
  return { ok: true, decision, requested }
}

async function readCurrent(call, repo, run) {
  if (run.event === 'push') {
    const branch = await call('GET', `${repo}/branches/${encodeURIComponent(run.head_branch)}`)
    return { mainTip: branch.commit?.sha }
  }
  // A fork's pull request is not in the run payload: find it by the branch it was opened from.
  const owner = run.head_repository?.owner?.login
  const head = encodeURIComponent(`${owner}:${run.head_branch}`)
  const pulls = await call('GET', `${repo}/pulls?state=open&head=${head}&per_page=10`)
  return {
    pulls: pulls.map(pull => ({
      number: pull.number,
      state: pull.state,
      head_sha: pull.head?.sha,
    })),
  }
}
