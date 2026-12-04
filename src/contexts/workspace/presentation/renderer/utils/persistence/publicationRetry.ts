import type { WriteFailure } from '@shared/sync/persistenceWriteOutcome'

/**
 * Retry policy of an unconfirmed shared publication. Pulling never waits on pushing: a failed save
 * only decides WHEN the pending edit is published again, never whether the client keeps reading.
 */
export const CONFLICT_BACKOFF = { initialMs: 250, capMs: 5_000 } as const
export const IO_BACKOFF = { initialMs: 1_000, capMs: 30_000 } as const
export const BACKOFF_JITTER_RATIO = 0.2

/**
 * A failure that is known not to have committed. The unknown outcome is not here on purpose: it
 * may have committed, so it is never replayed and has its own blocked-draft mode.
 */
export type RetryableWriteFailure = Omit<WriteFailure, 'outcome'> & {
  outcome: 'rejected' | 'notSubmitted'
}

export type PublicationFailureClass =
  | { kind: 'backoff'; cause: 'conflict' | 'io' }
  /** Validation-like rejection: only a changed candidate can succeed, so retry once per change. */
  | { kind: 'rebase'; code: string }

/** Discriminated: the retry timer, the one-shot rebase and the stall are never loose booleans. */
export type PublicationRetryState =
  | {
      status: 'backoff'
      cause: 'conflict' | 'io'
      attempt: number
      /** Absolute time (injected clock) the next publication is due. */
      dueAt: number
      /** The backoff reached its cap: only now is a conflict worth telling the user about. */
      atCap: boolean
      failure: WriteFailure
    }
  | { status: 'rebase'; code: string; candidateRaw: string; failure: WriteFailure }
  | { status: 'stalled'; code: string; candidateRaw: string; failure: WriteFailure }

export interface PublicationRetryEnv {
  now: () => number
  random: () => number
}
const defaultEnv: PublicationRetryEnv = { now: () => Date.now(), random: () => Math.random() }
let env = defaultEnv
/**
 * Tests inject the clock and the random source; `null` restores the defaults.
 * @internal
 */
export function configurePublicationRetryEnvForTests(
  next: Partial<PublicationRetryEnv> | null,
): void {
  env = next ? { ...defaultEnv, ...next } : defaultEnv
}

/** Total: a new reason or outcome fails to compile here instead of leaving an edit unowned. */
export function classifyPublicationFailure(
  failure: RetryableWriteFailure,
): PublicationFailureClass {
  switch (failure.reason) {
    case 'conflict':
      return { kind: 'backoff', cause: 'conflict' }
    case 'unavailable':
    case 'quota':
      return { kind: 'backoff', cause: 'io' }
    case 'io':
    case 'payload_too_large':
    case 'unknown':
      switch (failure.outcome) {
        case 'notSubmitted':
          return { kind: 'backoff', cause: 'io' }
        case 'rejected':
          return { kind: 'rebase', code: failure.error.code }
        default: {
          const unreachable: never = failure.outcome
          return unreachable
        }
      }
    default: {
      const unreachable: never = failure.reason
      return unreachable
    }
  }
}

function backoffDelay(
  cause: 'conflict' | 'io',
  attempt: number,
): { delayMs: number; atCap: boolean } {
  const { initialMs, capMs } = cause === 'conflict' ? CONFLICT_BACKOFF : IO_BACKOFF
  const base = Math.min(capMs, initialMs * 2 ** Math.min(attempt - 1, 30))
  const jitter = 1 + (env.random() * 2 - 1) * BACKOFF_JITTER_RATIO
  return { delayMs: base * jitter, atCap: base >= capMs }
}

/** The state after one more failed publication of `candidateRaw`. Total: every failure is owned. */
export function nextPublicationRetry(
  previous: PublicationRetryState | undefined,
  failure: RetryableWriteFailure,
  candidateRaw: string,
): PublicationRetryState {
  const classified = classifyPublicationFailure(failure)
  if (classified.kind === 'backoff') {
    const attempt =
      previous?.status === 'backoff' && previous.cause === classified.cause
        ? previous.attempt + 1
        : 1
    const { delayMs, atCap } = backoffDelay(classified.cause, attempt)
    return {
      status: 'backoff',
      cause: classified.cause,
      attempt,
      dueAt: env.now() + delayMs,
      atCap,
      failure,
    }
  }
  // A stalled publication earns exactly one attempt per changed candidate, so it stays stalled.
  const stalls =
    (previous?.status === 'stalled' && previous.code === classified.code) ||
    (previous?.status === 'rebase' &&
      previous.code === classified.code &&
      previous.candidateRaw === candidateRaw)
  return {
    status: stalls ? 'stalled' : 'rebase',
    code: classified.code,
    candidateRaw,
    failure,
  }
}

/** Milliseconds until a backoff publication is due, or null when nothing is held back. */
export function retryDelayMs(state: PublicationRetryState | undefined): number | null {
  return state?.status === 'backoff' ? Math.max(0, state.dueAt - env.now()) : null
}
