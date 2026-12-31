import {
  candidateText,
  errorCandidates,
  errorRetryable,
  presentedError,
  rememberWorkerRetryable,
  safeTerminalText,
} from './errorPresentation'
import type { CliIo } from './io'
import { shellFlavour } from './shellFlavour'
import type { ShellFlavour } from '../../../shared/utils/shellCommand'
import type { OptionSpec } from './command'
import { visibleText } from './visibleText'
/**
 * The error envelope carries exactly one retryable flag, at the top level (errorRetryable).
 * A Worker descriptor may still put its own retryable in details for the Desktop renderer;
 * every CliError drops it on construction and assignment, so no envelope can contradict itself,
 * and remembers a Worker "true" so the top-level flag can never deny it.
 */
function withoutRetryable(details: unknown): unknown {
  if (
    !details ||
    typeof details !== 'object' ||
    Array.isArray(details) ||
    !('retryable' in details)
  ) {
    return details
  }
  const rest = { ...(details as Record<string, unknown>) }
  delete rest.retryable
  return rememberWorkerRetryable(rest, (details as Record<string, unknown>).retryable === true)
}
export class CliError extends Error {
  #details: unknown
  /** Complete commands the caller can run as written; shown after the hint. */
  next?: readonly string[]
  constructor(
    public code: string,
    public exitCode: number,
    message: string,
    public hint?: string,
    details?: unknown,
    public debugMessage?: string,
    next?: readonly string[],
  ) {
    super(message)
    this.details = details
    if (next?.length) {
      this.next = next
    }
  }
  get details(): unknown {
    return this.#details
  }
  set details(value: unknown) {
    this.#details = withoutRetryable(value)
  }
}
/**
 * The same refusal in friendlier words: code, exit code, details (with the Worker's retryable),
 * debugMessage and next survive unless the caller passes its own hint or next.
 */
export function withMessage(
  error: CliError,
  message: string,
  hint?: string,
  next?: readonly string[],
): CliError {
  return new CliError(
    error.code,
    error.exitCode,
    message,
    hint,
    error.details,
    error.debugMessage,
    next ?? error.next,
  )
}
export function usage(message: string, hint?: string, next?: readonly string[]): never {
  throw new CliError('cli.usage', 2, message, hint, undefined, undefined, next)
}
/** The single producer of the public error envelope (stderr JSON and batch entries). */
export function errorEnvelope(
  error: CliError,
  safeToRepeat = true,
  flavour: ShellFlavour = 'posix',
  canonical?: (line: string) => string,
) {
  const candidates = errorCandidates(error)
  const { hint, next, details } = presentedError(error, flavour, canonical)
  return {
    code: error.code,
    retryable: errorRetryable(error, safeToRepeat),
    ...(candidates ? { candidates } : {}),
    message: error.message,
    hint,
    ...(next ? { next } : {}),
    details,
    ...(error.debugMessage ? { debugMessage: error.debugMessage } : {}),
  }
}
export function printError(
  io: CliIo,
  error: CliError,
  json: boolean,
  safeToRepeat = true,
  canonical?: (line: string) => string,
) {
  const candidates = errorCandidates(error)
  const profiles =
    error.details &&
    typeof error.details === 'object' &&
    'profiles' in error.details &&
    Array.isArray(error.details.profiles)
      ? error.details.profiles
      : []
  const searched = profiles.length
    ? `  searched profiles: ${profiles.map(safeTerminalText).join(', ')}\n`
    : ''
  const flags =
    error.details && typeof error.details === 'object'
      ? (error.details as Record<string, unknown>)
      : {}
  const dispatch =
    typeof flags.pasteDispatchAttempted === 'boolean' &&
    typeof flags.submitDispatchAttempted === 'boolean'
      ? `  paste attempted: ${flags.pasteDispatchAttempted ? 'yes' : 'no'}; Enter attempted: ${flags.submitDispatchAttempted ? 'yes' : 'no'}. ${flags.submitDispatchAttempted ? 'Submission is unconfirmed.' : flags.pasteDispatchAttempted ? 'Text may be in the editor.' : 'Nothing was sent by this call.'}\n`
      : flags.deliveryOutcome === 'unknown'
        ? '  delivery outcome: unknown.\n'
        : ''
  const lastKnown = flags.lastKnown ? `  lastKnown: ${JSON.stringify(flags.lastKnown)}\n` : ''
  const flavour = shellFlavour(io.env)
  const presented = presentedError(error, flavour, canonical)
  const next = (presented.next ?? [])
    .map(command => `  next: ${safeTerminalText(command)}\n`)
    .join('')
  // One error is one block of lines the CLI started. The message is one line, and a hint that
  // continues (its own `Run:` list) continues indented under `hint:`, so no title, path or Worker
  // sentence inside either can begin a line that reads as `next:` or as another error.
  const hint = presented.hint
    ? `  hint: ${visibleText(presented.hint, { keepLines: true }).replaceAll('\n', '\n    ')}\n`
    : ''
  io.stderr.write(
    io.stderr.isTTY && !json
      ? `error[${error.code}]: ${visibleText(error.message)}\n${searched}${dispatch}${lastKnown}${candidateText(candidates)}${hint}${next}`
      : `${JSON.stringify({ error: errorEnvelope(error, safeToRepeat, flavour, canonical) })}\n`,
  )
}

export function choiceMessage(field: string, value: unknown, choices: readonly unknown[]) {
  return `Invalid ${field} ${JSON.stringify(value) ?? 'undefined'}: expected one of ${choices.map(choice => (choice === '' ? '""' : String(choice))).join(', ') || 'none'}`
}

export function inputErrorMessage(id: string, message?: string) {
  return `Invalid input for ${id}: ${message && message !== 'The request was invalid.' ? message : 'check the input fields against "opencove api schema ' + id + '"'}`
}

function inputAtPath(input: unknown, path: unknown[]): unknown {
  return path.reduce<unknown>(
    (value, key) =>
      value && typeof value === 'object' && Object.hasOwn(value, String(key))
        ? (value as Record<string, unknown>)[String(key)]
        : undefined,
    input,
  )
}

/** Recover choice diagnostics only after the server has rejected the request. */
export function inputChoiceIssues(input: unknown, options: Record<string, OptionSpec> = {}) {
  return Object.values(options).flatMap(spec => {
    if (!spec.inputPath || !spec.choices || typeof spec.choices === 'function') {
      return []
    }
    const path = spec.inputPath.split('.')
    const received = inputAtPath(input, path)
    const value =
      typeof received === 'string' && spec.normalize ? spec.normalize(received) : received
    return received === null || received === undefined || spec.choices.includes(String(value))
      ? []
      : [{ path, code: 'invalid_value', values: spec.choices, received }]
  })
}

export function validationError(
  id: string,
  issues: unknown[],
  exitCode = 2,
  code = 'cli.usage',
  input?: unknown,
) {
  const summaries = issues.slice(0, 3).map(issue => {
    const item = issue && typeof issue === 'object' ? (issue as Record<string, unknown>) : {}
    const path = Array.isArray(item.path) ? item.path.join('.') : 'input'
    const choices = Array.isArray(item.values)
      ? item.values
      : Array.isArray(item.options)
        ? item.options
        : undefined
    if (choices) {
      const received = Object.hasOwn(item, 'received')
        ? item.received
        : Object.hasOwn(item, 'input')
          ? item.input
          : inputAtPath(input, Array.isArray(item.path) ? item.path : [])
      return choiceMessage(path || 'input', received, choices)
    }
    const message =
      item.code === 'invalid_type' && typeof item.expected === 'string'
        ? `expected ${item.expected}`
        : typeof item.message === 'string' && item.message !== 'The request was invalid.'
          ? item.message
          : 'invalid value'
    // An issue of the whole input that is no wrong type (`custom`) is a sentence on its own.
    return path || item.code !== 'custom' ? `${path || 'input'}: ${message}` : message
  })
  return new CliError(
    code,
    exitCode,
    summaries.length && summaries.every(summary => summary.startsWith('Invalid '))
      ? summaries.join('; ')
      : inputErrorMessage(id, summaries.join('; ') || undefined),
    issues
      .map(issue =>
        issue && typeof issue === 'object' && 'hint' in issue ? issue.hint : undefined,
      )
      .find((hint): hint is string => typeof hint === 'string'),
    { issues },
  )
}
