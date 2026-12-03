// Tells apart why the jobs of one CI attempt are not green. One classifier serves main-status and
// the capacity re-run workflow, so that both read an attempt the same way.
//
//   unacquired  no runner, no steps and GitHub's "not acquired" annotation: the hosted runner pool
//               had no machine and GitHub cancelled the job after about 15 minutes
//   unknown     the same without the annotation read: only the annotation text tells it from a job
//               a person cancelled in the queue, so no guess is made (and no re-run follows)
//   superseded  a cancel: a newer push to the pull request, or a person
//   failed      anything else that is not green
//   skipped     never ran; it neither makes the attempt red nor hides the cause of a skip, because
//               the job that caused it is classified itself
//   derived     the required PR check (REQUIRED_CHECK_NAME): it only reports the jobs it waits for,
//               so its failure is never a cause; those jobs are classified themselves
//
// An attempt is "capacity only" when at least one job is unacquired and every other job that is
// not green is unacquired, skipped or derived.

export const NOT_ACQUIRED_MESSAGE = 'not acquired by Runner'

// The name of the ci.yml job that the "CI required" ruleset requires on main.
export const REQUIRED_CHECK_NAME = 'PR checks'

const GREEN = new Set(['success', 'neutral'])

const hasNoRunner = job => !job.runner_name && (job.steps ?? []).length === 0

// annotations: the messages of the job's check run, or null when they could not be read (any
// API error).
// Returns null for a job that is green or has not finished.
export function classifyJob(job, annotations) {
  if (job.status !== 'completed' || GREEN.has(job.conclusion)) {
    return null
  }
  const named = (jobClass, rule = null) => ({ id: job.id, name: job.name, class: jobClass, rule })
  if (job.name === REQUIRED_CHECK_NAME) {
    return named('derived')
  }
  if (job.conclusion === 'skipped') {
    return named('skipped')
  }
  if (job.conclusion === 'cancelled') {
    if (hasNoRunner(job)) {
      if (!annotations) {
        return named('unknown', 'unreadable')
      }
      if (annotations.some(message => message.includes(NOT_ACQUIRED_MESSAGE))) {
        return named('unacquired', 'annotation')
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
    classified.every(job => ['unacquired', 'skipped', 'derived'].includes(job.class))
  return { jobs: classified, capacityOnly }
}

// Reads the annotations of the candidates through `call(method, path)`, then classifies. An
// annotation that cannot be read leaves that job unknown.
export async function classifyAttemptFromApi({ call, repo, jobs }) {
  const annotationsById = {}
  for (const job of annotationCandidates(jobs)) {
    try {
      const annotations = await call('GET', `${repo}/check-runs/${job.id}/annotations`)
      annotationsById[job.id] = (annotations ?? []).map(entry => String(entry.message ?? ''))
    } catch {
      // Left unknown.
    }
  }
  return classifyAttempt(jobs, annotationsById)
}
