import { describe, expect, it } from 'vitest'
import {
  LocalWorkerStartError,
  describeStartFailure,
  formatStartAttemptLine,
} from '../../../src/app/main/worker/localWorkerStartAttempt'

describe('describeStartFailure', () => {
  it('describes each typed kind', () => {
    expect(describeStartFailure(new LocalWorkerStartError('timeout', 'x'))).toBe(
      'timeout (no ready line within 7500 ms)',
    )
    expect(describeStartFailure(new LocalWorkerStartError('exited', 'x', { exitCode: 3 }))).toBe(
      'exited before ready (code=3)',
    )
    expect(describeStartFailure(new LocalWorkerStartError('exited', 'x'))).toBe(
      'exited before ready (code=1)',
    )
    expect(
      describeStartFailure(new LocalWorkerStartError('unreachable', 'x', { healthMs: 42 })),
    ).toBe('endpoint unreachable (health check 42 ms)')
  })

  it('falls back to the message for any other error, such as a repair refusal', () => {
    expect(describeStartFailure(new Error('worker.external_owner_unreachable'))).toBe(
      'worker.external_owner_unreachable',
    )
    expect(describeStartFailure('plain text')).toBe('plain text')
  })
})

describe('formatStartAttemptLine', () => {
  it('uses the typed spawn-to-ready time when it is known, the elapsed time otherwise', () => {
    const typed = new LocalWorkerStartError('unreachable', 'x', { spawnToReadyMs: 11, healthMs: 5 })
    expect(
      formatStartAttemptLine({ kind: 'failed', attempt: 2, error: typed, elapsedSinceSpawnMs: 99 }),
    ).toBe(
      '[opencove] local worker start attempt 2 failed after 11 ms: endpoint unreachable (health check 5 ms)\n',
    )
    expect(
      formatStartAttemptLine({
        kind: 'failed',
        attempt: 1,
        error: new Error('boom'),
        elapsedSinceSpawnMs: 99,
      }),
    ).toBe('[opencove] local worker start attempt 1 failed after 99 ms: boom\n')
  })
})
