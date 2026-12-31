import { describe, expect, it } from 'vitest'
import { startupFailureText } from '../../../src/app/main/startup/startupFailureText'
import { LocalWorkerStartError } from '../../../src/app/main/worker/localWorkerStartAttempt'
import { unsupportedWorkerError } from '../../../src/shared/compat/peerVersion'
import { createAppError } from '../../../src/shared/errors/appError'

const LOG = '/profile/logs/runtime-diagnostics.log'

describe('startupFailureText', () => {
  it.each([
    ['en', 'timeout', 'did not answer in time'],
    ['en', 'exited', 'exit code 1'],
    ['en', 'unreachable', 'could not connect to it'],
    ['zh-CN', 'timeout', '没有及时响应'],
    ['zh-CN', 'exited', '退出码 1'],
    ['zh-CN', 'unreachable', '无法连接到它'],
  ] as const)('says in %s why a Worker did not start (%s)', (language, kind, reason) => {
    const { detail } = startupFailureText(
      language,
      new LocalWorkerStartError(kind, 'internal', { exitCode: 1 }),
      LOG,
    )
    expect(detail).toContain(reason)
    expect(detail).toContain(LOG)
    expect(detail).not.toContain('internal')
  })

  it.each([
    ['en', 'signal SIGKILL', 'exit code'],
    ['zh-CN', '信号 SIGKILL', '退出码'],
  ] as const)('names in %s the signal that ended the Worker', (language, named, notNamed) => {
    const { detail } = startupFailureText(
      language,
      new LocalWorkerStartError('exited', 'internal', { exitSignal: 'SIGKILL' }),
      LOG,
    )
    expect(detail).toContain(named)
    expect(detail).not.toContain(notNamed)
  })

  it('repeats what the Worker said', () => {
    const { detail } = startupFailureText(
      'en',
      new LocalWorkerStartError('exited', 'internal', {
        exitCode: 1,
        readWorkerOutput: () => '[opencove-worker] Error: file is not a database\n',
      }),
      LOG,
    )
    expect(detail).toContain('The Worker said: Error: file is not a database')
  })

  it('names the other owner instead of an error code', () => {
    const error = createAppError('worker.external_owner_unreachable')
    expect(startupFailureText('en', error, LOG).detail).toContain('Another Worker')
    expect(startupFailureText('zh-CN', error, LOG).detail).toContain('另一个 Worker')
  })

  it.each([
    ['en', '0.5.3', 'The Worker on this computer runs OpenCove 0.5.3.'],
    ['en', undefined, 'The Worker on this computer runs OpenCove (unknown version).'],
    ['zh-CN', '0.5.3', '这台电脑上的 Worker 运行的是 OpenCove 0.5.3。'],
    ['zh-CN', undefined, '这台电脑上的 Worker 运行的是 OpenCove （未知版本）。'],
  ] as const)('says in %s that the running Worker is too old (%s)', (language, version, reason) => {
    const { detail } = startupFailureText(language, unsupportedWorkerError(null, version), LOG)
    expect(detail.startsWith(reason)).toBe(true)
    expect(detail).toContain('opencove worker stop')
    expect(detail).not.toContain('{{')
    expect(detail).not.toContain('…')
  })

  it('keeps an unexpected reason short enough for a dialog that does not scroll', () => {
    const { detail } = startupFailureText('en', new Error('x'.repeat(5_000)), LOG)
    expect(detail.length).toBeLessThan(800)
    expect(detail).toContain(LOG)
  })
})
