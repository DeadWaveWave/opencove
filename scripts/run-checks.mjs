#!/usr/bin/env node
// Runs read-only package scripts in parallel: `node scripts/run-checks.mjs <script>...`. The callers
// are `verify:repo` and `verify:checks` in package.json, which hold the lists.
import { readFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { expandChecks, runChecks } from './lib/parallel-checks.mjs'

// Several checks use more than one thread themselves (tsc, oxlint), and each holds a few hundred MB.
const DEFAULT_CONCURRENCY = 3

const names = process.argv.slice(2)
if (names.length === 0) {
  process.stderr.write('Usage: node scripts/run-checks.mjs <package script>...\n')
  process.exit(2)
}
const configured = Number(process.env.OPENCOVE_CHECKS_CONCURRENCY)
const concurrency =
  Number.isInteger(configured) && configured > 0
    ? configured
    : Math.min(DEFAULT_CONCURRENCY, availableParallelism())

const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'))
const failures = await runChecks({
  checks: expandChecks(scripts, names),
  concurrency,
  write: text => process.stdout.write(text),
})
process.exitCode = failures.length === 0 ? 0 : 1
