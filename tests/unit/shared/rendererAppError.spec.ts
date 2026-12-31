import { describe, expect, it } from 'vitest'
import { OpenCoveAppError } from '../../../src/shared/errors/appError'
import {
  reviveRendererAppError,
  toRendererAppErrorDescriptor,
} from '../../../src/shared/errors/rendererAppError'
import { persistenceWriteFailure } from '../../../src/shared/sync/persistenceWriteOutcome'

describe('public renderer errors', () => {
  it('revives safe application semantics across every code', () => {
    const error = reviveRendererAppError({
      code: 'agent.launch_failed',
      details: {
        managedClaudeLaunch: true,
        phase: 'afterSpawn',
        secret: 'SECRET',
      },
      debugMessage: 'SECRET',
      params: { token: 'SECRET' },
    })
    expect(error).toBeInstanceOf(OpenCoveAppError)
    expect(error).toBeInstanceOf(Error)
    expect((error as OpenCoveAppError).details).toEqual({
      managedClaudeLaunch: true,
      phase: 'afterSpawn',
    })
    expect(JSON.stringify(error)).not.toContain('SECRET')
  })
  it.each([
    null,
    {},
    { code: 'toString' },
    Object.create({ code: 'common.invalid_input' }),
    { code: 'future.error' },
  ])('keeps invalid metadata uncertain: %j', value => {
    const error = reviveRendererAppError(value)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(OpenCoveAppError)
    expect(persistenceWriteFailure(error).outcome).toBe('unknown')
  })
  it('does not invoke getters or walk cycles', () => {
    const input = {
      code: 'common.invalid_input',
      get details() {
        throw Error('SECRET')
      },
    }
    expect(toRendererAppErrorDescriptor(input)).toEqual({ code: 'common.invalid_input' })
    const details: Record<string, unknown> = {}
    details.self = details
    expect(toRendererAppErrorDescriptor({ code: 'common.invalid_input', details })).toEqual({
      code: 'common.invalid_input',
    })
  })
  // #892: the renderer bridge keeps the reasons that tell a mount refusal from any other
  // invalid input, and only these reasons.
  it.each([
    'space_outside_worker_mount',
    'directory_outside_worker_mount',
    'directory_outside_local_mount',
  ])('keeps the reason %s of an invalid input across the renderer bridge', reason => {
    expect(
      toRendererAppErrorDescriptor({
        code: 'common.invalid_input',
        details: { reason, path: '/secret' },
      }),
    ).toEqual({ code: 'common.invalid_input', details: { reason } })
    expect(
      toRendererAppErrorDescriptor({ code: 'common.invalid_input', details: { reason: 'other' } }),
    ).toEqual({ code: 'common.invalid_input' })
  })
  // #999: without the outcome a change that may have been made reads as one to try again.
  it.each([
    { code: 'worker.request_timeout', details: { reason: 'read_timeout' } },
    { code: 'worker.request_timeout', details: { outcome: 'unknown' } },
    { code: 'worker.unavailable', details: { outcome: 'unknown' } },
    { code: 'terminal.kill_failed', details: { outcome: 'unknown' } },
    { code: 'filesystem.read_file_bytes_failed', params: { reason: 'too_large' } },
  ])('keeps what stopped a request to another Worker or a file read: %j', descriptor => {
    expect(toRendererAppErrorDescriptor(descriptor)).toEqual(descriptor)
  })
  // Without the versions the window can only say that two protocol versions do not match.
  it.each([
    { worker: null, workerVersion: '0.5.3', ownVersion: '0.8.0', oldestVersion: '0.6.0' },
    { worker: 'Studio', workerVersion: null, ownVersion: '0.8.0', oldestVersion: '0.6.0' },
  ])('keeps the versions of a Worker that is too old: %j', versions => {
    const descriptor = {
      code: 'common.protocol_incompatible',
      details: { reason: 'worker_too_old', ...versions },
    }
    expect(
      toRendererAppErrorDescriptor({
        ...descriptor,
        details: { ...descriptor.details, token: 'SECRET' },
      }),
    ).toEqual(descriptor)
    expect(reviveRendererAppError(descriptor).message).toContain('0.6.0 and later')
  })
  it('passes no details of another protocol mismatch', () => {
    expect(
      toRendererAppErrorDescriptor({
        code: 'common.protocol_incompatible',
        details: { reason: 'other', ownVersion: '0.8.0' },
      }),
    ).toEqual({ code: 'common.protocol_incompatible' })
  })
  it('recognizes only the exact legacy revision diagnostic', () => {
    expect(
      toRendererAppErrorDescriptor({
        code: 'persistence.invalid_state',
        debugMessage: 'sync.writeState revision conflict (base=12, current=13)',
      })?.details,
    ).toEqual({ reason: 'revisionConflict' })
    expect(
      toRendererAppErrorDescriptor({
        code: 'persistence.invalid_state',
        debugMessage: 'SECRET revision conflict',
      })?.details,
    ).toBeUndefined()
  })
  it.each(['common.unexpected', 'agent.managed_launch_commit_failed'] as const)(
    'does not infer rejection from application identity alone: %s',
    code => {
      expect(persistenceWriteFailure(reviveRendererAppError({ code })).outcome).toBe('unknown')
    },
  )
  it('keeps resolved rejection semantics distinct from transport uncertainty', () => {
    expect(
      persistenceWriteFailure(reviveRendererAppError({ code: 'persistence.invalid_state' }))
        .outcome,
    ).toBe('rejected')
  })
})
