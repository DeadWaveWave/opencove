// Tells apart why the jobs of one CI attempt are not green. One classifier serves main-status and
// the capacity re-run workflow, so that both read an attempt the same way.
//
//   unacquired  no runner, no steps and GitHub's "not acquired" annotation: the hosted runner pool
//               had no machine and GitHub cancelled the job after about 15 minutes
//   superseded  a cancel: a newer push to the pull request, or a person
//   failed      anything else that is not green
//   skipped     never ran; it neither makes the attempt red nor hides the cause of a skip, because
//               the job that caused it is classified itself
//
// An attempt is "capacity only" when at least one job is unacquired and every other job that is
// not green is unacquired or skipped.

export const NOT_ACQUIRED_MESSAGE = 'not acquired by Runner'
export const FALLBACK_MINUTES = 10

const GREEN = new Set(['success', 'neutral'])

const hasNoRunner = job => !job.runner_name && (job.steps ?? []).length === 0

function minutesLost(job) {
  return (Date.parse(job.completed_at) - Date.parse(job.created_at)) / 60_000
}

// annotations: the messages of the job's check run, or null when they could not be read.
// Returns null for a job that is green or has not finished.
export function classifyJob(job, annotations) {
  if (job.status !== 'completed' || GREEN.has(job.conclusion)) {
    return null
  }
  const named = (jobClass, rule = null) => ({ id: job.id, name: job.name, class: jobClass, rule })
  if (job.conclusion === 'skipped') {
    return named('skipped')
  }
  if (job.conclusion === 'cancelled') {
    if (hasNoRunner(job)) {
      if (annotations && annotations.some(message => message.includes(NOT_ACQUIRED_MESSAGE))) {
        return named('unacquired', 'annotation')
      }
      if (!annotations && minutesLost(job) >= FALLBACK_MINUTES) {
        return named('unacquired', 'duration-fallback')
      }
    }
    return named('superseded')
  }
  return named('failed')
}

// The jobs whose annotations decide: cancelled, with no runner and no steps.
export const annotationCandidates = jobs =>
  jobs.filter(
    job => job.status === 'completed' && job.conclusion === 'cancelled' && hasNoRunner(job),
  )

export function classifyAttempt(jobs, annotationsById = {}) {
  const classified = jobs
    .map(job => classifyJob(job, annotationsById[job.id] ?? null))
    .filter(Boolean)
  const capacityOnly =
    classified.some(job => job.class === 'unacquired') &&
    classified.every(job => job.class === 'unacquired' || job.class === 'skipped')
  return { jobs: classified, capacityOnly }
}

// Reads the annotations of the candidates through `call(method, path)`, then classifies. An
// annotation that cannot be read leaves that job to the duration rule.
export async function classifyAttemptFromApi({ call, repo, jobs }) {
  const annotationsById = {}
  for (const job of annotationCandidates(jobs)) {
    try {
      const annotations = await call('GET', `${repo}/check-runs/${job.id}/annotations`)
      annotationsById[job.id] = (annotations ?? []).map(entry => String(entry.message ?? ''))
    } catch {
      // Left to the duration rule.
    }
  }
  return classifyAttempt(jobs, annotationsById)
}
