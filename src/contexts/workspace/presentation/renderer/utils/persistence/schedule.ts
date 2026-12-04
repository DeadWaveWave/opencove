import {
  getPendingPublication,
  persistenceScope,
  subscribePendingPublication,
  type PendingPublication,
} from './publicationState'
import { requestCanonicalRefresh } from './canonicalRefresh'
import type { PersistedAppState } from '../../types'
import { DEFAULT_PERSIST_WRITE_DEBOUNCE_MS } from './constants'
import type { PersistWriteResult } from './types'
import { retryDelayMs } from './publicationRetry'
import { writePersistedState } from './write'

const SYNC_PERSIST_WRITE_DEBOUNCE_MS = 120

type Producer = () => PersistedAppState

let scheduledPersistedStateProducer: Producer | null = null
let scheduledPersistedStateScope = -1
let scheduledPersistedStateTimer: number | null = null
let scheduledPersistedStateOnResult: ((result: PersistWriteResult) => void) | null = null
/**
 * The latest result consumer. A write scheduled by the sync refresh names none, yet its result
 * (a retry that finally succeeds, or fails again) must reach the same banner owner.
 */
let latestPersistedStateOnResult: ((result: PersistWriteResult) => void) | null = null
/** The timer is a retry backoff, not a debounce: its write is HELD until the backoff elapses. */
let scheduledPersistedStateHeld = false
/** The queued producer only re-publishes a failed save; no newer edit asked for it. */
let scheduledPersistedStateRetained = false
let persistFlushInFlight = false
let persistFlushRequested = false
let persistFlushExplicit = false
/** Failed (or dropped) writes so far; a caller compares it before and after its own wait. */
let failedWriteCount = 0
let flushPromise: Promise<void> | null = null
let flushPromiseResolve: (() => void) | null = null

function resolveFlushPromiseIfIdle(): void {
  if (!flushPromiseResolve) {
    return
  }

  if (persistFlushInFlight || persistFlushRequested) {
    return
  }

  if (scheduledPersistedStateProducer && !scheduledPersistedStateHeld) {
    return
  }

  flushPromiseResolve()
  flushPromiseResolve = null
  flushPromise = null
}

function ensureFlushPromise(): Promise<void> {
  if (flushPromise) {
    return flushPromise
  }

  flushPromise = new Promise(resolve => {
    flushPromiseResolve = resolve
  })

  return flushPromise
}

function shouldUseSyncDebounce(): boolean {
  if (typeof window === 'undefined') {
    return false
  }

  return typeof window.opencoveApi?.sync?.onStateUpdated === 'function'
}

function resolveDefaultPersistWriteDebounceMs(): number {
  return shouldUseSyncDebounce()
    ? SYNC_PERSIST_WRITE_DEBOUNCE_MS
    : DEFAULT_PERSIST_WRITE_DEBOUNCE_MS
}

function clearWriteTimer(): void {
  if (typeof window !== 'undefined' && scheduledPersistedStateTimer !== null) {
    window.clearTimeout(scheduledPersistedStateTimer)
  }
  scheduledPersistedStateTimer = null
  scheduledPersistedStateHeld = false
}

/** Arm the single write timer: a backoff hold while a retry is owed, else the debounce. */
function armWriteTimer(debounceMs: number = resolveDefaultPersistWriteDebounceMs()): void {
  if (typeof window === 'undefined' || !scheduledPersistedStateProducer) {
    return
  }
  if (scheduledPersistedStateTimer !== null) {
    return
  }
  const hold = retryDelayMs(getPendingPublication()?.retry)
  scheduledPersistedStateHeld = hold !== null
  scheduledPersistedStateTimer = window.setTimeout(() => {
    scheduledPersistedStateTimer = null
    scheduledPersistedStateHeld = false
    flushScheduledPersistedStateWrite({ timer: true })
  }, hold ?? debounceMs)
}

export function schedulePersistedStateWrite(
  producer: Producer,
  options: { delayMs?: number; onResult?: (result: PersistWriteResult) => void } = {},
): void {
  if (typeof window === 'undefined') {
    return
  }

  scheduledPersistedStateScope = persistenceScope()
  scheduledPersistedStateProducer = producer
  scheduledPersistedStateRetained = false
  if (options.onResult) {
    latestPersistedStateOnResult = options.onResult
  }
  scheduledPersistedStateOnResult =
    options.onResult ?? scheduledPersistedStateOnResult ?? latestPersistedStateOnResult

  // A held backoff timer keeps holding: the newest producer is published when it fires.
  armWriteTimer(options.delayMs)
}

/**
 * Follow the pending publication. A retry owed means the queued write waits for its backoff; a
 * settled pending cancels the hold, and nothing stays armed while nothing is pending.
 */
function followPendingPublication(next: PendingPublication | null): void {
  const hold = retryDelayMs(next?.retry)
  if (hold === null) {
    if (!scheduledPersistedStateHeld) {
      return
    }
    clearWriteTimer()
    if (scheduledPersistedStateRetained) {
      scheduledPersistedStateProducer = null
      scheduledPersistedStateOnResult = null
      scheduledPersistedStateRetained = false
      resolveFlushPromiseIfIdle()
    } else {
      armWriteTimer()
    }
    return
  }
  if (scheduledPersistedStateProducer) {
    // Move a running debounce (or an earlier hold) onto the new backoff.
    clearWriteTimer()
    armWriteTimer()
  }
}
subscribePendingPublication(followPendingPublication)

export function flushScheduledPersistedStateWrite(options: { timer?: true } = {}): void {
  clearWriteTimer()

  if (persistFlushInFlight) {
    persistFlushRequested = true
    persistFlushExplicit ||= !options.timer
    return
  }

  const producer = scheduledPersistedStateProducer
  const onResult = scheduledPersistedStateOnResult
  const scope = scheduledPersistedStateScope

  if (!producer) {
    resolveFlushPromiseIfIdle()
    return
  }

  scheduledPersistedStateProducer = null
  scheduledPersistedStateOnResult = null
  scheduledPersistedStateRetained = false
  if (scope !== persistenceScope()) {
    failedWriteCount += 1
    requestCanonicalRefresh({ reason: 'connect' })
    resolveFlushPromiseIfIdle()
    return
  }
  persistFlushInFlight = true

  void writePersistedState(producer())
    .then(result => {
      if (scope !== persistenceScope()) {
        return
      }
      if (!result.ok) {
        failedWriteCount += 1
        // Keep the producer: if the failure owes a retry, it is published again after the backoff.
        if (
          !scheduledPersistedStateProducer &&
          retryDelayMs(getPendingPublication()?.retry) !== null
        ) {
          scheduledPersistedStateProducer = producer
          scheduledPersistedStateScope = scope
          scheduledPersistedStateOnResult = onResult
          scheduledPersistedStateRetained = true
        }
      }
      onResult?.(result)
    })
    .finally(() => {
      persistFlushInFlight = false
      const explicit = persistFlushExplicit
      persistFlushExplicit = false

      if (!persistFlushRequested) {
        armWriteTimer()
        resolveFlushPromiseIfIdle()
        return
      }

      persistFlushRequested = false

      if (scheduledPersistedStateProducer) {
        if (!explicit && retryDelayMs(getPendingPublication()?.retry) !== null) {
          armWriteTimer()
          resolveFlushPromiseIfIdle()
        } else {
          flushScheduledPersistedStateWrite()
        }
      } else {
        resolveFlushPromiseIfIdle()
      }
    })
}

/** @internal Test seam: whether a write timer (debounce or backoff hold) is armed. */
export function isPersistedStateWriteTimerArmedForTests(): boolean {
  return scheduledPersistedStateTimer !== null
}

/**
 * Flush and wait. Resolves true when none of the writes that finished during this wait failed;
 * the answer concerns this wait only, never an earlier write.
 */
export async function flushScheduledPersistedStateWriteAsync(): Promise<boolean> {
  if (typeof window === 'undefined') {
    return true
  }

  const failuresBefore = failedWriteCount
  flushScheduledPersistedStateWrite()

  if (
    persistFlushInFlight ||
    persistFlushRequested ||
    (scheduledPersistedStateProducer && !scheduledPersistedStateHeld)
  ) {
    await ensureFlushPromise()
  }
  return failedWriteCount === failuresBefore
}

/**
 * Flush an edit that is only waiting on its debounce. A write held for a retry backoff stays held:
 * the refresh that asks must read regardless, and its pending reconciles that edit.
 */
export async function flushDebouncedPersistedStateWriteAsync(): Promise<void> {
  if (scheduledPersistedStateProducer && !scheduledPersistedStateHeld) {
    await flushScheduledPersistedStateWriteAsync()
  }
}
