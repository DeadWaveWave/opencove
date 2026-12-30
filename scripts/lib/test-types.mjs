// Type errors of the test files, per file, against a baseline that may only fall. Vitest strips
// types without reading them, so a fixture that lacks a new required field, or a mock with the
// wrong shape, stays green until it fails somewhere else or hides a defect.
import { compareRatchet, formatRatchetIssues, serializeRatchet } from './ratchet.mjs'

export const TEST_TYPES_LABEL = 'test-types'
export const TEST_TYPES_RULE = 'type-error'
export const RATCHET_FILE = 'scripts/test-types-ratchet.json'

const ERROR_LINE = /^(\S.*?)\((\d+),(\d+)\): error (TS\d+): (.*)$/
// A message about the project itself, such as a bad option, has no file in front of it.
const PROJECT_ERROR_LINE = /^error TS\d+: .*$/
// "Type instantiation is excessively deep": a limit of the compiler, reached or not depending on how
// it spreads the files over its parallel checkers. Every other count is the same in every run.
const DEPTH_LIMIT = 'TS2589'

/**
 * Splits `tsc --pretty false` output into the errors of test files, per file, and what is not a
 * test's debt: an error in production code or in the project settings. Those always fail.
 */
export function parseTypeErrors(output, isTestFile) {
  const errors = []
  const foreign = []
  for (const line of output.split(/\r?\n/)) {
    const match = ERROR_LINE.exec(line)
    if (match) {
      const file = match[1].replaceAll('\\', '/')
      const error = { file, line: Number(match[2]), code: match[4], message: match[5] }
      if (!isTestFile(file)) {
        foreign.push(error)
      } else if (error.code !== DEPTH_LIMIT) {
        errors.push(error)
      }
    } else if (PROJECT_ERROR_LINE.test(line)) {
      foreign.push({ file: null, message: line })
    }
  }
  return { errors, foreign }
}

export function countTypeErrors(errors) {
  const byFile = {}
  for (const { file } of errors) {
    byFile[file] = (byFile[file] ?? 0) + 1
  }
  return { [TEST_TYPES_RULE]: byFile }
}

export function serializeTestTypesRatchet(counts) {
  return serializeRatchet(counts, [TEST_TYPES_RULE])
}

const formatError = ({ file, line, code, message }) =>
  file === null ? message : `${file}:${line} ${code} ${message}`

function describeChange(file, now, before, errors) {
  if (now < before) {
    return `${before} -> ${now} type errors. Lock the improvement in with \`pnpm test-types:ratchet\`.`
  }
  const listed = errors.filter(error => error.file === file).map(formatError)
  const known = before === 0 ? '' : ` ${before} of them were there before.`
  return `${before} -> ${now} type errors.${known}\n    ${listed.join('\n    ')}`
}

export function compareTestTypes(errors, baseline) {
  return compareRatchet({
    counts: countTypeErrors(errors),
    baseline,
    rules: [TEST_TYPES_RULE],
    describe: (_rule, now, before, file) => describeChange(file, now, before, errors),
  })
}

export function formatTestTypesReport({ issues, foreign }) {
  const foreignText =
    foreign.length === 0
      ? ''
      : `[${TEST_TYPES_LABEL}] ${foreign.length} error(s) outside the test files:\n${foreign
          .map(error => `- ${formatError(error)}\n`)
          .join('')}`
  return (
    foreignText +
    formatRatchetIssues(issues, {
      title: 'Type errors',
      footer:
        'Fix the types of the test. Only a file that already had errors keeps them; its count may only fall.',
      label: TEST_TYPES_LABEL,
    })
  )
}
