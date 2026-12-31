import { describe, expect, it } from 'vitest'
import { version } from '../../../package.json'
import {
  assertSupportedWorkerVersion,
  isSupportedPeerVersion,
  OLDEST_SUPPORTED_PEER_VERSION,
  unsupportedWorkerError,
} from '../../../src/shared/compat/peerVersion'
import { formatAppErrorMessage, OpenCoveAppError } from '../../../src/shared/errors/appError'
import { readWorkerTooOld } from '../../../src/shared/errors/workerTooOldError'
import { isWorkerConnectionRefusal } from '../../../src/shared/sync/managedClaudeWorkerCompatibility'
import { persistenceWriteFailure } from '../../../src/shared/sync/persistenceWriteOutcome'

const refusal = (reported: unknown): OpenCoveAppError => {
  try {
    assertSupportedWorkerVersion('buildbox:4400', reported)
  } catch (error) {
    return error as OpenCoveAppError
  }
  throw new Error('It was not refused.')
}

describe('the version of a peer', () => {
  it.each(['0.6.0', '0.6.3', '0.7.0', '0.10.0', '1.0.0', version])('works with %s', reported => {
    expect(isSupportedPeerVersion(reported)).toBe(true)
  })

  it('counts a nightly build as its stable version', () => {
    expect(isSupportedPeerVersion('0.6.0-nightly.20261219.1')).toBe(true)
    expect(isSupportedPeerVersion('0.5.3-nightly.20261210.1')).toBe(false)
  })

  // Every build since 0.3.2 carries its version, so a Worker that names none is older than that.
  it.each([['0.5.3'], ['0.1.0'], [null], [undefined], [''], ['dev'], ['0.7'], ['v0.7.0'], [7]])(
    'does not work with %s',
    reported => {
      expect(isSupportedPeerVersion(reported)).toBe(false)
    },
  )

  it('supports the oldest version it names', () => {
    expect(isSupportedPeerVersion(OLDEST_SUPPORTED_PEER_VERSION)).toBe(true)
  })
})

describe('the refusal of a Worker that is too old', () => {
  it('names both versions, what happens to the sessions and how to update', () => {
    const error = refusal('0.5.3')
    expect(error.code).toBe('common.protocol_incompatible')
    expect(error.details).toEqual({
      reason: 'worker_too_old',
      worker: 'buildbox:4400',
      workerVersion: '0.5.3',
      ownVersion: version,
      oldestVersion: OLDEST_SUPPORTED_PEER_VERSION,
    })
    const message = formatAppErrorMessage(error)
    expect(message).toContain('The Worker buildbox:4400 runs OpenCove 0.5.3')
    expect(message).toContain(
      `This is OpenCove ${version}, which works with ${OLDEST_SUPPORTED_PEER_VERSION} and later`,
    )
    expect(message).toContain('Sessions that run there go on')
    expect(message).toContain('only after that Worker is updated, or with the older app')
    expect(message).toContain(`install OpenCove ${version}`)
    // An app from before this rule prints the debug message or the text of the code.
    expect(error.debugMessage).toBe(message)
  })

  it('says how to update the Worker on this computer, which has no name', () => {
    const error = unsupportedWorkerError(null, '0.5.3')!
    expect(error.message).toContain('The Worker on this computer runs OpenCove 0.5.3.')
    expect(error.message).toContain('run opencove worker stop')
    expect(readWorkerTooOld(error)).toMatchObject({ worker: null, workerVersion: '0.5.3' })
  })

  it('says it when the Worker names no version, and never repeats what it answered instead', () => {
    const error = refusal('\u001b[2Jnonsense')
    expect(readWorkerTooOld(error)).toMatchObject({ workerVersion: null })
    expect(error.message).toContain('does not say which version of OpenCove it runs')
    expect(JSON.stringify(error.toDescriptor())).not.toContain('nonsense')
  })

  it('is a refusal of the connection, and nothing was saved', () => {
    expect(isWorkerConnectionRefusal(refusal('0.5.3'))).toBe(true)
    expect(persistenceWriteFailure(refusal('0.5.3')).outcome).toBe('rejected')
  })

  it('reads the refusal back from a plain descriptor, and nothing else', () => {
    expect(readWorkerTooOld(refusal('0.5.3').toDescriptor())?.workerVersion).toBe('0.5.3')
    expect(readWorkerTooOld({ code: 'common.protocol_incompatible' })).toBeNull()
    expect(
      readWorkerTooOld({
        code: 'worker.unavailable',
        details: refusal('0.5.3').details,
      }),
    ).toBeNull()
    expect(readWorkerTooOld(new Error('x'))).toBeNull()
  })

  it('lets a supported Worker pass', () => {
    expect(() => assertSupportedWorkerVersion('buildbox:4400', '0.6.0')).not.toThrow()
  })
})
