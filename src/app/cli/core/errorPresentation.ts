import type { CliError } from './errors'
import type { ShellFlavour } from '../../../shared/utils/shellCommand'
import { renderNextIn } from './shellFlavour'

/** Closed allowlist: a code alone, an absent reason or a new reason never permits retry. */
const retryableReasons: Readonly<Record<string, readonly string[]>> = {
  'context.unreachable': ['connection_refused'],
  'worker.unavailable': ['connection_refused'],
  'worker.request_timeout': ['read_timeout'],
  'transport.timeout': ['read_timeout'],
  'agent.wait_timeout': ['wait_timeout'],
  'terminal.wait_timeout': ['wait_timeout'],
}

const workerRetryable = Symbol('workerRetryable')

/** Keep the Worker's "safe to send again" out of the printed details, but never lose it. */
export function rememberWorkerRetryable(
  details: Record<string, unknown>,
  retryable: boolean,
): Record<string, unknown> {
  if (retryable) {
    Object.defineProperty(details, workerRetryable, { value: true, enumerable: false })
  }
  return details
}

/** True when the Worker said the request is safe to repeat, or the code/reason is on the list. */
export function errorRetryable(error: CliError, safeToRepeat: boolean): boolean {
  const details = error.details as Record<string | symbol, unknown> | undefined
  if (details?.[workerRetryable] === true) {
    return true
  }
  return (
    safeToRepeat &&
    details?.deliveryOutcome !== 'unknown' &&
    details?.pasteDispatchAttempted !== true &&
    details?.submitDispatchAttempted !== true &&
    typeof details?.reason === 'string' &&
    Object.hasOwn(retryableReasons, error.code) &&
    retryableReasons[error.code].includes(details.reason)
  )
}

function stringList(value: unknown): string[] {
  return (Array.isArray(value) ? value : [value]).filter(
    (item): item is string => typeof item === 'string' && item.trim() !== '',
  )
}

/**
 * What an error says once: Worker-suggested commands (details.next) become the top-level next,
 * a hint already contained in the message is dropped, details that repeat the message, hint or
 * next are dropped, and empty details are omitted. Every `next` (also inside details) is spelled
 * canonically and rendered for the caller's shell here, the one place an error's commands leave
 * the process.
 */
export function presentedError(
  error: CliError,
  flavour: ShellFlavour = 'posix',
  canonical?: (line: string) => string,
): {
  hint?: string
  next?: string[]
  details?: unknown
} {
  const message = error.message
  const hint = error.hint?.trim() && !message.includes(error.hint) ? error.hint : undefined
  const raw = error.details
  const record =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : undefined
  const next = [...new Set([...(error.next ?? []), ...stringList(record?.next)])]
  // An ambiguity whose details are the candidate list itself is printed once, as candidates.
  let details: unknown = error.exitCode === 6 && Array.isArray(raw) ? undefined : raw
  if (record) {
    const repeats = (value: unknown) =>
      typeof value === 'string' &&
      (message.includes(value) || value === error.hint || value === hint)
    const rest = { ...record }
    delete rest.next
    // Candidates are printed once, at the top level (errorCandidates).
    if (Array.isArray(rest.candidates)) {
      delete rest.candidates
    }
    if (repeats(rest.message)) {
      delete rest.message
    }
    if (repeats(rest.hint)) {
      delete rest.hint
    }
    details = Object.keys(rest).length ? rest : undefined
  }
  return renderNextIn(
    {
      ...(hint ? { hint } : {}),
      ...(next.length ? { next } : {}),
      ...(details !== undefined ? { details } : {}),
    },
    flavour,
    canonical,
  )
}

export function errorCandidates(error: CliError): unknown[] | undefined {
  const details = error.details as Record<string, unknown> | undefined
  const candidates =
    details && Array.isArray(details.candidates)
      ? details.candidates
      : error.exitCode === 6 && Array.isArray(details)
        ? details
        : undefined
  return candidates?.map(candidate => {
    if (!candidate || typeof candidate !== 'object') {
      return candidate
    }
    if ('spaceId' in candidate && !('id' in candidate)) {
      return { ...candidate, id: candidate.spaceId, kind: 'space', title: candidate.spaceName }
    }
    if ('userData' in candidate && !('id' in candidate)) {
      return { ...candidate, id: candidate.userData, kind: 'profile' }
    }
    return candidate
  })
}

/** Escape terminal and bidi controls in untrusted display text; JSON retains original values. */
export function safeTerminalText(value: unknown): string {
  return String(value).replace(
    /[\p{Cc}\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu,
    character => {
      const escaped = JSON.stringify(character).slice(1, -1)
      return escaped === character
        ? `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`
        : escaped
    },
  )
}

export function candidateText(candidates: unknown[] | undefined): string {
  if (!candidates?.length) {
    return ''
  }
  return (
    '  Candidates:\n' +
    candidates
      .map(candidate => {
        const c =
          candidate && typeof candidate === 'object' ? (candidate as Record<string, unknown>) : {}
        return `    ${[c.id, c.kind, c.title ?? c.name, c.space ?? c.spaceName ?? c.directoryPath]
          .filter(v => v !== undefined && v !== null)
          .map(safeTerminalText)
          .join('  ')}`
      })
      .join('\n') +
    '\n'
  )
}
