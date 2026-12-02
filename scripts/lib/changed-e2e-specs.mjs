import { fileFilter } from './e2e-shards.mjs'

// An E2E spec that a pull request adds or changes runs three times before the merge: once in its
// Ubuntu shard, and twice more in the repeat step of that shard. Three of the six flaky-test
// ci-red issues of two weeks (#781, #825, #845) were specs that had changed the day before.
// Only the spec files the change itself touched count. A changed helper does not pull in the
// specs that import it.

export const REPEAT_EACH = 2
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
      '--',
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
