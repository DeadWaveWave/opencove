#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { listCases } from './check-e2e-budget.mjs'
import { BUDGET_DIRECTORY, readBaselineParts } from './lib/e2e-report.mjs'
import {
  baseRevision,
  changedSpecs,
  parseNameStatus,
  repeatInvocation,
  selectRepeatSpecs,
} from './lib/changed-e2e-specs.mjs'
import { planShards, shardCountFor } from './lib/e2e-shards.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const git = (...args) => {
  const result = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' })
  if (result.error || result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${result.error ?? result.stderr}`)
  }
  return result.stdout
}
const log = line => process.stdout.write(`[e2e-repeat] ${line}\n`)

function main() {
  const { values } = parseArgs({
    options: { os: { type: 'string' }, shard: { type: 'string' }, print: { type: 'boolean' } },
  })
  const current = Number(values.shard)
  if (values.os !== 'ubuntu' || !Number.isInteger(current) || current < 1) {
    throw new Error(
      'Usage: node scripts/run-changed-e2e-repeat.mjs --os ubuntu --shard <n> [--print]',
    )
  }
  const event = process.env.GITHUB_EVENT_NAME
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
  const changed = changedSpecs(
    parseNameStatus(git('diff', '--name-status', '-z', '--no-renames', base, 'HEAD')),
  )
  log(`${changed.length} E2E spec file(s) added or changed since ${base.slice(0, 12)}.`)
  if (changed.length === 0) {
    log('Nothing to repeat.')
    return
  }

  const baseline = readBaselineParts(resolve(ROOT, BUDGET_DIRECTORY), 'duration-ubuntu')
  const { shards } = planShards(listCases(), baseline, shardCountFor('ubuntu'))
  const selection = selectRepeatSpecs({
    changed,
    shards: shards.map(shard => shard.files),
    current,
  })
  if (selection.notRun.length > 0) {
    log(`No Ubuntu shard runs these, so they are not repeated: ${selection.notRun.join(', ')}`)
  }
  if (selection.elsewhere.length > 0) {
    log(`Repeated by their own shard: ${selection.elsewhere.join(', ')}`)
  }
  if (selection.repeat.length === 0) {
    log(`Shard ${current} has none of them; nothing to repeat here.`)
    return
  }
  log(`Shard ${current} repeats ${selection.repeat.join(', ')} twice more (3 runs in all).`)
  if (values.print) {
    return
  }
  const invocation = repeatInvocation({
    files: selection.repeat,
    os: 'ubuntu',
    shard: current,
    env: process.env,
  })
  const result = spawnSync('pnpm', invocation.args, {
    cwd: ROOT,
    env: invocation.env,
    stdio: 'inherit',
  })
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0) {
    process.stdout.write(
      `::error::The E2E repeat of a changed spec failed in shard ${current}: ${selection.repeat.join(', ')}. The spec passed its first run and failed in the repeat, so it is flaky.\n`,
    )
    process.exitCode = result.status ?? 1
  }
}

try {
  main()
} catch (error) {
  process.stderr.write(`[e2e-repeat] ${error.message}\n`)
  process.exitCode = 1
}
