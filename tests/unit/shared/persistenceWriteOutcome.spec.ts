import { describe, expect, it } from 'vitest'
import { classifyWriteResult } from '@shared/sync/persistenceWriteOutcome'
import type { PersistWriteFailureReason } from '@shared/contracts/dto'

type Failure = Parameters<typeof classifyWriteResult>[0] & { ok: false }

const failure = (reason: string, code: Failure['error']['code']): Failure => ({
  ok: false,
  reason: reason as PersistWriteFailureReason,
  error: { code },
})

describe('outcome of a failed write that does not state one', () => {
  it.each([
    // A validation refusal: SQLite gives it the reason "unknown", and the error code decides.
    ['unknown', 'persistence.invalid_state', 'rejected'],
    ['unknown', 'persistence.owned_node_identity_conflict', 'rejected'],
    ['quota', 'persistence.quota_exceeded', 'rejected'],
    ['unavailable', 'persistence.unavailable', 'rejected'],
    // The write may have landed before the I/O failed.
    ['io', 'persistence.io_failed', 'unknown'],
    ['unknown', 'persistence.io_failed', 'unknown'],
    ['unknown', 'persistence.unavailable', 'unknown'],
    // A reason this version does not know, from a newer Worker, proves nothing either.
    ['reason_from_a_newer_worker', 'persistence.io_failed', 'unknown'],
  ] as const)('%s with %s is %s', (reason, code, outcome) => {
    expect(classifyWriteResult(failure(reason, code))).toEqual({
      ...failure(reason, code),
      outcome,
    })
  })

  it('keeps an outcome the writer stated', () => {
    const stated = { ...failure('io', 'persistence.io_failed'), outcome: 'notSubmitted' as const }
    expect(classifyWriteResult(stated)).toBe(stated)
  })
})
