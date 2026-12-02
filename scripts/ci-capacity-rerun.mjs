#!/usr/bin/env node

import { appendFileSync } from 'node:fs'
import { dryRunFrom, runCapacityRerun } from './lib/ci-capacity-rerun.mjs'

const args = process.argv.slice(2)
const known = new Set(['--replay'])
if (args.some(arg => !known.has(arg))) {
  process.stderr.write(
    'Usage: RUN_ID=<id> DRY_RUN=true|false node scripts/ci-capacity-rerun.mjs [--replay]\n',
  )
  process.exit(1)
}

// The workflow passes only the run id and the dry-run switch. Everything else is read through the
// API, so nothing the pull request controls reaches this script. --replay is for judging an old
// attempt locally.
const summaryPath = process.env.GITHUB_STEP_SUMMARY
const result = await runCapacityRerun({
  fetchImpl: fetch,
  env: process.env,
  dryRun: dryRunFrom(process.env),
  replay: args.includes('--replay'),
  writeSummary: text => {
    if (summaryPath) {
      appendFileSync(summaryPath, text)
    }
  },
})
process.exit(result.ok ? 0 : 1)
