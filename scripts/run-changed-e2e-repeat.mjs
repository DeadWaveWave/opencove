#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { listCases } from './check-e2e-budget.mjs'
import { runChangedE2eRepeat } from './lib/changed-e2e-specs.mjs'
import { BUDGET_DIRECTORY, readBaselineParts } from './lib/e2e-report.mjs'
import { planShards, shardCountFor } from './lib/e2e-shards.mjs'

// The repeat step of an Ubuntu E2E shard; the logic is in lib/changed-e2e-specs.mjs.
const ROOT = fileURLToPath(new URL('..', import.meta.url))

function git(...args) {
  const result = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' })
  if (result.error || result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${result.error ?? result.stderr}`)
  }
  return result.stdout
}

function loadShards() {
  const baseline = readBaselineParts(resolve(ROOT, BUDGET_DIRECTORY), 'duration-ubuntu')
  const { shards } = planShards(listCases(), baseline, shardCountFor('ubuntu'))
  return shards.map(shard => shard.files)
}

try {
  const { values } = parseArgs({
    options: { os: { type: 'string' }, shard: { type: 'string' }, print: { type: 'boolean' } },
  })
  process.exitCode = runChangedE2eRepeat({
    os: values.os,
    shard: Number(values.shard),
    print: values.print,
    env: process.env,
    git,
    loadShards,
    spawn: (command, args, options) =>
      spawnSync(command, args, { cwd: ROOT, env: options.env, stdio: 'inherit' }),
    log: line => process.stdout.write(`${line}\n`),
  })
} catch (error) {
  process.stderr.write(`[e2e-repeat] ${error.message}\n`)
  process.exitCode = 1
}
