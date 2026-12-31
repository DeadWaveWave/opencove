import { fileFilter } from './e2e-shards.mjs'

// An E2E spec that a pull request adds or changes runs three times before the merge: once in its
// Ubuntu shard, and twice more in the repeat step of that shard. Three of the six flaky-test
// ci-red issues of two weeks (#781, #825, #845) were specs that had changed the day before.
// Only the spec files the change itself touched count. A changed helper does not pull in the
// specs that import it.

export const REPEAT_EACH = 2
// More changed specs than this in one shard is a refactor or a codemod, not a new test: the repeat
// is skipped there. The most in one change over two weeks was 4.
export const MAX_REPEAT_SPECS = 10
const E2E_SPEC = /^tests\/e2e\/.+\.spec\.ts$/
const comparePath = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

// `git diff --name-status -z --no-renames`: status, NUL, path, NUL, and so on. With the renames
// off, a rename is a delete of the old path and an add of the new one.
export function parseNameStatus(raw) {
  const fields = raw.split('\0')
  const entries = []
  for (let index = 0; index + 1 < fields.length; index += 2) {
    entries.push({ status: fields[index], path: fields[index + 1] })
  }
  return entries
}

// Added or modified E2E spec files, once each, in path order. A deleted spec has nothing to run.
export function changedSpecs(entries) {
  const paths = entries
    .filter(entry => (entry.status === 'A' || entry.status === 'M') && E2E_SPEC.test(entry.path))
    .map(entry => entry.path)
  return [...new Set(paths)].sort(comparePath)
}

// shards: the files of every Ubuntu shard as the planner assigned them; current: this shard's number.
// repeat: the changed specs of this shard. elsewhere: changed specs of another shard, which that
// shard repeats. notRun: changed specs no Ubuntu shard runs (a macOS-only or Windows-only file).
export function selectRepeatSpecs({ changed, shards, current }) {
  const mine = new Set(shards[current - 1] ?? [])
  const all = new Set(shards.flat())
  return {
    repeat: changed.filter(file => mine.has(file)),
    elsewhere: changed.filter(file => !mine.has(file) && all.has(file)),
    notRun: changed.filter(file => !all.has(file)),
  }
}

// The revision the change is diffed against. A pull request run checks out the merge of the
// pull request into its base, so the first parent of HEAD is the base. A manual run checks out a
// branch tip, so the base is the merge base with main. Never a guess.
export function baseRevision({ event, parents = [], mergeBase }) {
  if (event === 'pull_request') {
    if (parents.length !== 2) {
      throw new Error('the checkout of a pull request run must be a merge commit (two parents).')
    }
    return parents[0]
  }
  if (event === 'workflow_dispatch') {
    if (!mergeBase) {
      throw new Error('a manual run needs the merge base with origin/main.')
    }
    return mergeBase
  }
  throw new Error(`no changed-spec base for a ${event} run: the repeat does not run there.`)
}

// The base of the run and the specs that changed since. `git` runs git and returns its output.
export function readChangedSpecs({ event, git }) {
  const parents =
    event === 'pull_request'
      ? git('rev-list', '--parents', '-n', '1', 'HEAD').trim().split(' ').slice(1)
      : []
  if (event === 'workflow_dispatch') {
    // The checkout of a manual run holds the branch only; the merge base needs main as well.
    git('fetch', '--no-tags', 'origin', '+main:refs/remotes/origin/main')
  }
  const mergeBase =
    event === 'workflow_dispatch' ? git('merge-base', 'origin/main', 'HEAD').trim() : undefined
  const base = baseRevision({ event, parents, mergeBase })
  const diff = git('diff', '--name-status', '-z', '--no-renames', base, 'HEAD')
  return { base, changed: changedSpecs(parseNameStatus(diff)) }
}

// The Playwright run of the repeat. Its report goes to its own file and carries no shard plan, so
// the duration summary, the budget checks and the retried-test judge see only the shard run.
export function repeatInvocation({ files, os, shard, env }) {
  if (files.length === 0) {
    throw new Error('the repeat has no files; Playwright would run the whole suite.')
  }
  const { OPENCOVE_E2E_SHARD_PLAN: _plan, ...rest } = env
  return {
    args: [
      'test:e2e',
      ...files.map(fileFilter),
      '--repeat-each',
      String(REPEAT_EACH),
      '--retries',
      '0',
    ],
    env: {
      ...rest,
      OPENCOVE_E2E_TEST_MATCH: '**/*.spec.ts',
      OPENCOVE_E2E_RETRIES: '0',
      OPENCOVE_E2E_JSON_REPORT: `artifacts/e2e-repeat/${os}-${shard}.json`,
    },
  }
}

// The whole of the repeat step, with git, the plan, the child process and the log passed in so
// that it can be tested. Returns the exit status of the step. `loadShards` returns the files of
// every Ubuntu shard, as the planner assigned them; it is read only when a spec changed.
export function runChangedE2eRepeat({
  os,
  shard,
  print = false,
  env,
  git,
  loadShards,
  spawn,
  log,
}) {
  if (os !== 'ubuntu' || !Number.isInteger(shard) || shard < 1) {
    throw new Error(
      'Usage: node scripts/run-changed-e2e-repeat.mjs --os ubuntu --shard <n> [--print]',
    )
  }
  const { base, changed } = readChangedSpecs({ event: env.GITHUB_EVENT_NAME, git })
  log(
    `[e2e-repeat] ${changed.length} E2E spec file(s) added or changed since ${base.slice(0, 12)}.`,
  )
  if (changed.length === 0) {
    log('[e2e-repeat] Nothing to repeat.')
    return 0
  }

  const selection = selectRepeatSpecs({ changed, shards: loadShards(), current: shard })
  if (selection.notRun.length > 0) {
    log(
      `[e2e-repeat] No Ubuntu shard runs these, so they are not repeated: ${selection.notRun.join(', ')}`,
    )
  }
  if (selection.elsewhere.length > 0) {
    log(`[e2e-repeat] Repeated by their own shard: ${selection.elsewhere.join(', ')}`)
  }
  if (selection.repeat.length === 0) {
    log(`[e2e-repeat] Shard ${shard} has none of them; nothing to repeat here.`)
    return 0
  }
  if (selection.repeat.length > MAX_REPEAT_SPECS) {
    log(
      `[e2e-repeat] Shard ${shard} has ${selection.repeat.length} changed specs, more than ${MAX_REPEAT_SPECS}: a change that size is a refactor, not a new test, so the repeat is skipped.`,
    )
    return 0
  }
  log(
    `[e2e-repeat] Shard ${shard} repeats ${selection.repeat.join(', ')} twice more (3 runs in all).`,
  )
  if (print) {
    return 0
  }
  const invocation = repeatInvocation({ files: selection.repeat, os, shard, env })
  const result = spawn('pnpm', invocation.args, { env: invocation.env })
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0) {
    log(
      `::error::The job failed in the repeat of a changed spec (shard ${shard}): ${selection.repeat.join(', ')}. It passed its first run and failed in the repeat, so it is flaky.`,
    )
    return result.status ?? 1
  }
  return 0
}
