#!/usr/bin/env node
import './lib/isolateHostEnvironment.mjs'

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { readChangedSpecs } from './lib/changed-e2e-specs.mjs'
import {
  runSelectedE2E,
  selectChangedMacosE2E,
  selectMacosPlatformE2E,
} from './lib/macos-platform-e2e.mjs'
import { QUICK_E2E_GROUPS } from './precommit-e2e-selection.mjs'

const args = process.argv.slice(2)
if (args.some(arg => arg !== '--print') || args.length > 1) {
  process.stderr.write('Usage: node scripts/run-macos-platform-e2e.mjs [--print]\n')
  process.exit(1)
}

function git(...gitArgs) {
  const result = spawnSync('git', gitArgs, { encoding: 'utf8' })
  if (result.error || result.status !== 0) {
    throw new Error(
      `git ${gitArgs[0]} failed: ${result.error?.message ?? (result.stderr || 'no output')}`,
    )
  }
  return result.stdout
}

function selectTests() {
  const trackedFiles = git('ls-files', '-z', '--', 'tests/e2e').split('\0').filter(Boolean)
  const tests = selectMacosPlatformE2E({
    trackedFiles,
    coreTests: QUICK_E2E_GROUPS.core.tests,
  })
  const event = process.env.GITHUB_EVENT_NAME
  if (event !== 'pull_request') {
    return tests
  }
  const { run, later } = selectChangedMacosE2E({
    changed: readChangedSpecs({ event, git }).changed,
    readSource: file => readFileSync(file, 'utf8'),
  })
  process.stderr.write(
    `[e2e:macos-platform] ${run.length} changed E2E files run here: ${run.join(', ') || 'none'}\n`,
  )
  if (later.length > 0) {
    process.stderr.write(
      `::notice::macOS runs these changed E2E files for the first time on main: ${later.join(', ')}\n`,
    )
  }
  return [...new Set([...tests, ...run])].sort()
}

let tests
try {
  tests = selectTests()
} catch (error) {
  process.stderr.write(`[e2e:macos-platform] ${error.message}\n`)
  process.exit(1)
}

if (args.includes('--print')) {
  process.stdout.write(`${tests.join('\n')}\n`)
  process.exit(0)
}

process.stdout.write(`[e2e:macos-platform] ${tests.length} E2E files selected.\n`)
process.exit(runSelectedE2E({ tests, spawnSyncImpl: spawnSync }))
