#!/usr/bin/env node
// Type-checks every test (`tests/tsconfig.json`) and compares the errors per file with
// `scripts/test-types-ratchet.json`. A file that is not listed there must have none.
//
//   pnpm test-types:check    fails when a count differs from the baseline
//   pnpm test-types:ratchet  rewrites the baseline, refusing when the total would rise against the
//                            merge base with origin/main (see "Ratchet Baseline Guard" in
//                            DEVELOPMENT.md)
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { guardRatchetUpdate, parseAcceptRises } from './lib/ratchet-git.mjs'
import {
  RATCHET_FILE,
  TEST_TYPES_LABEL,
  compareTestTypes,
  countTypeErrors,
  formatTestTypesReport,
  parseTypeErrors,
  serializeTestTypesRatchet,
} from './lib/test-types.mjs'

const DEFAULT_REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PROJECT = 'tests/tsconfig.json'
const UPDATE_FLAG = '--update-ratchet'

const isTestFile = file => file.startsWith('tests/') || /\.spec\.tsx?$/.test(file)

/** Runs the pinned compiler; `files` is how many repository tests it read. */
export function runCompiler(root) {
  const result = spawnSync(
    process.execPath,
    [
      resolve(root, 'node_modules/typescript/bin/tsc'),
      '-p',
      PROJECT,
      '--noEmit',
      '--pretty',
      'false',
      '--listFiles',
    ],
    { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
  )
  if (result.error || result.signal) {
    throw new Error(`tsc did not finish: ${result.error?.message ?? result.signal}`)
  }
  return { output: result.stdout + result.stderr, status: result.status }
}

function countTestFiles(output, root) {
  const prefix = `${root.replaceAll('\\', '/')}/`
  return output
    .split(/\r?\n/)
    .map(line => line.replaceAll('\\', '/'))
    .filter(line => line.startsWith(prefix) && isTestFile(line.slice(prefix.length))).length
}

export function runTestTypesCheck({
  root = DEFAULT_REPO_ROOT,
  updateRatchet = false,
  acceptRises = [],
  compile = runCompiler,
  stdout = process.stdout,
  stderr = process.stderr,
} = {}) {
  const { output, status } = compile(root)
  const files = countTestFiles(output, root)
  const { errors, foreign } = parseTypeErrors(output, isTestFile)
  if (files === 0) {
    stderr.write(`[${TEST_TYPES_LABEL}] read 0 test files: this is not a pass.\n${output}`)
    return 1
  }
  // The compiler failed for a reason this script does not understand: never report that as clean.
  if (status !== 0 && errors.length + foreign.length === 0) {
    stderr.write(`[${TEST_TYPES_LABEL}] tsc exited with ${status} and named no error.\n`)
    return 1
  }

  const path = resolve(root, RATCHET_FILE)
  if (updateRatchet && foreign.length === 0) {
    const next = serializeTestTypesRatchet(countTypeErrors(errors))
    const guard = guardRatchetUpdate({
      root,
      path: RATCHET_FILE,
      next,
      acceptRises,
      hint: 'Fix the types of the test instead of recording the error.',
      label: TEST_TYPES_LABEL,
    })
    if (!guard.ok) {
      stderr.write(guard.text)
      return 1
    }
    writeFileSync(path, next)
    stdout.write(`${guard.text}[${TEST_TYPES_LABEL}] wrote ${RATCHET_FILE}\n`)
    return 0
  }

  const baseline = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
  const issues = updateRatchet ? [] : compareTestTypes(errors, baseline)
  if (issues.length + foreign.length > 0) {
    stderr.write(formatTestTypesReport({ issues, foreign }))
    return 1
  }
  const withErrors = new Set(errors.map(error => error.file)).size
  stdout.write(
    `[${TEST_TYPES_LABEL}] checked ${files} test files: ${files - withErrors} without a type error, ${withErrors} with ${errors.length} known ones\n`,
  )
  return 0
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : null
if (invokedPath === import.meta.url) {
  try {
    const { rules, rest } = parseAcceptRises(process.argv.slice(2))
    const updateRatchet = rest.includes(UPDATE_FLAG)
    const unknown = rest.filter(argument => argument !== UPDATE_FLAG)
    if (unknown.length > 0) {
      throw new Error(`unsupported argument(s): ${unknown.join(' ')}`)
    }
    if (rules.length > 0 && !updateRatchet) {
      throw new Error(`--accept-rise only applies together with ${UPDATE_FLAG}.`)
    }
    process.exitCode = runTestTypesCheck({ updateRatchet, acceptRises: rules })
  } catch (error) {
    process.stderr.write(`[${TEST_TYPES_LABEL}] ${error.message}\n`)
    process.exitCode = 2
  }
}
