#!/usr/bin/env node
// Reports the tests of a Playwright run that passed only on a retry.
//
//   node scripts/check-e2e-retried-tests.mjs <playwright-report.json>
//
// After the merge and on manual runs, the macOS shards and the Windows E2E step give a failed test
// one retry, so a test that fails and then passes does not turn the run red. This script makes each
// such test a warning annotation and a row of the job summary. It never fails because of a retried
// test, only when it cannot read the report. Pull request runs do not retry: there a failed test
// fails its step.
import { appendFileSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { collectRetriedTests } from './lib/e2e-retried-tests.mjs'

const USAGE = 'Usage: check-e2e-retried-tests.mjs <playwright-report.json>'

export function parseArguments(args) {
  if (args.length !== 1 || args[0].startsWith('-')) {
    throw new Error(USAGE)
  }
  return { reportPath: args[0] }
}

function readText(path) {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

// GitHub reads `::warning title=…::message` from the log. These characters would end the command
// or one of its parts.
const escapeMessage = value =>
  String(value).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')
const escapeProperty = value => escapeMessage(value).replaceAll(':', '%3A').replaceAll(',', '%2C')

export function formatAnnotation(level, title, message) {
  return `::${level} title=${escapeProperty(title)}::${escapeMessage(message)}`
}

const escapeCell = value =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('|', '&#124;')
    .replace(/[\r\n]+/g, ' ')

const RETRIED_TITLE = 'Test passed only on a retry'

/** The job summary for a run with retried tests; empty for a run without. */
export function formatSummary(retried) {
  if (!retried.length) {
    return ''
  }
  return [
    '### E2E tests that passed only on a retry',
    '',
    '| Test | Failed attempts |',
    '| --- | --- |',
    ...retried.map(test => `| ${escapeCell(test.id)} | ${escapeCell(test.problems.join('; '))} |`),
    '',
  ].join('\n')
}

const print = line => process.stdout.write(`${line}\n`)

export function run(args, { env = process.env, log = print } = {}) {
  const { reportPath } = parseArguments(args)
  const raw = readText(reportPath)
  if (raw === null) {
    throw new Error(`No Playwright report at ${reportPath}: the E2E step must write one.`)
  }
  const retried = collectRetriedTests(JSON.parse(raw))

  if (!retried.length) {
    log('[e2e-retried] No test needed a retry.')
  }
  for (const test of retried) {
    log(formatAnnotation('warning', RETRIED_TITLE, `${test.id}: ${test.problems.join('; ')}`))
  }
  if (env.GITHUB_OUTPUT) {
    appendFileSync(env.GITHUB_OUTPUT, `retried=${retried.length > 0}\n`)
  }
  const summary = formatSummary(retried)
  if (env.GITHUB_STEP_SUMMARY && summary) {
    appendFileSync(env.GITHUB_STEP_SUMMARY, summary)
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    run(process.argv.slice(2))
  } catch (error) {
    process.stderr.write(
      `[e2e-retried] ${error instanceof Error ? error.message : String(error)}\n`,
    )
    process.exitCode = 1
  }
}
