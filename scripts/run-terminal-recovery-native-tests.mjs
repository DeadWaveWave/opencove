#!/usr/bin/env node
import './lib/isolateHostEnvironment.mjs'

import { spawnSync } from 'node:child_process'
import path from 'node:path'
import electronPath from 'electron'
import { selectNativeSpecs } from './lib/native-specs.mjs'
import { readStagedChanges } from './lib/staged-changes.mjs'
import { isDocumentationOnly } from './precommit-e2e-selection.mjs'

// The local gate passes --staged; CI and `verify:full` run the contracts whatever has changed.
if (process.argv.includes('--staged') && isDocumentationOnly(readStagedChanges())) {
  process.stdout.write(
    '[native contracts] SKIPPED: only documentation is staged, and nothing that is built or shipped. No contract ran.\n',
  )
  process.exit(0)
}

const result = spawnSync(
  electronPath,
  [
    path.resolve('node_modules/vitest/vitest.mjs'),
    '--run',
    ...selectNativeSpecs(process.argv.slice(2)),
  ],
  {
    cwd: process.cwd(),
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: 'inherit',
  },
)

if (result.error) {
  process.stderr.write(`${result.error.message}\n`)
}
process.exit(result.status ?? 1)
