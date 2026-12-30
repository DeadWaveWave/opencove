#!/usr/bin/env node
import './lib/isolateHostEnvironment.mjs'

import { spawnSync } from 'node:child_process'
import path from 'node:path'
import electronPath from 'electron'
import { selectNativeSpecs } from './lib/native-specs.mjs'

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
