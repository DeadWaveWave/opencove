import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_UI_LANGUAGE } from '@contexts/settings/domain/agentSettings'
import { applyUiLanguage } from '@app/renderer/i18n'
import { unsupportedWorkerError } from '@shared/compat/peerVersion'
import { OWN_VERSION } from '@shared/contracts/controlSurface/clientVersion'
import { createAppError } from '@shared/errors/appError'
import { toRendererAppErrorDescriptor } from '@shared/errors/rendererAppError'
import { RendererTransportError } from '@shared/errors/rendererTransportError'
import { unknownOutcomeDetails } from '@shared/errors/unknownOutcome'
import { toAgentNodeTitle, toErrorMessage, toFailureMessage, toRelativeTime } from './format'

// #999: a Worker that ran out of time was reported as unavailable, in English only.
const workerErrors = [
  [
    { code: 'worker.request_timeout', details: { reason: 'read_timeout' } },
    'The Worker did not answer in time. Try again, or check the connection to it.',
    'Worker 未在规定时间内响应。请重试，或检查与它的连接。',
  ],
  [
    { code: 'worker.request_timeout', details: { outcome: 'unknown' } },
    'The Worker did not answer in time. The change may have been made: check before you repeat it.',
    'Worker 未在规定时间内响应。更改可能已经生效：请先确认，再决定是否重复操作。',
  ],
  [
    { code: 'filesystem.read_file_bytes_failed', params: { reason: 'too_large' } },
    'This file is too large to open here.',
    '此文件过大，无法在此打开。',
  ],
] as const

// A change whose request broke off, or whose answer cannot be read: Desktop said it in English only.
const unansweredChanges = [
  ['the request of a window', () => new RendererTransportError()],
  [
    'the request of Home to another Worker',
    () =>
      createAppError('worker.unavailable', { details: unknownOutcomeDetails('home_to_worker') }),
  ],
] as const

describe('format', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-15T12:00:00.000Z'))
  })

  afterEach(async () => {
    await applyUiLanguage(DEFAULT_UI_LANGUAGE)
    vi.useRealTimers()
  })

  it('localizes relative time using the active UI language', async () => {
    await applyUiLanguage('en')
    expect(toRelativeTime('2026-03-15T11:59:00.000Z')).toBe('1 minute ago')

    await applyUiLanguage('zh-CN')
    expect(toRelativeTime('2026-03-15T11:59:00.000Z')).toBe('1分钟前')
  })

  it('localizes fallback labels in non-hook helpers', async () => {
    await applyUiLanguage('zh-CN')
    expect(toErrorMessage(null)).toBe('未知错误')
    expect(toAgentNodeTitle('opencode', null)).toBe('opencode · 默认模型')
    expect(toAgentNodeTitle('pi', null)).toBe('pi · 默认模型')
    expect(toAgentNodeTitle('kimi', null)).toBe('kimi · 默认模型')
  })

  it.each(workerErrors)('names what stopped a request in both languages: %j', async (...row) => {
    const [descriptor, en, zh] = row
    await applyUiLanguage('en')
    expect([toErrorMessage(descriptor), toErrorMessage(createAppError(descriptor))]).toEqual([
      en,
      en,
    ])
    await applyUiLanguage('zh-CN')
    expect([toErrorMessage(createAppError(descriptor)), toErrorMessage(descriptor)]).toEqual([
      zh,
      zh,
    ])
  })

  it.each(unansweredChanges)(
    'says that a change without a clear answer may have been made: %s',
    async (_name, create) => {
      await applyUiLanguage('en')
      const en =
        'OpenCove got no clear answer. The change may have been made: check before you repeat it.'
      const failed = (message: string) => `It failed: ${message}`
      expect(toErrorMessage(create())).toBe(en)
      // "It failed" would contradict it, so the sentence stands alone.
      expect(toFailureMessage(create(), failed)).toBe(en)
      await applyUiLanguage('zh-CN')
      const zh = '未收到明确答复。更改可能已经生效：请先确认，再决定是否重复操作。'
      expect(toErrorMessage(create())).toBe(zh)
      expect(toFailureMessage(create(), failed)).toBe(zh)
    },
  )

  it.each([
    ['another', 'buildbox', 'Worker buildbox 运行的是'],
    ['the Home', null, '这台电脑上的 Worker 运行的是'],
  ])('names both versions of %s Worker that is too old', async (_name, worker, zh) => {
    const refusal = unsupportedWorkerError(worker, '0.5.3')!
    // As a window gets it from the main process.
    const error = toRendererAppErrorDescriptor(refusal.toDescriptor())
    await applyUiLanguage('en')
    // The app shows the sentences that the CLI prints.
    expect(toErrorMessage(error)).toBe(refusal.message)
    expect(toErrorMessage(error)).toContain(`OpenCove ${OWN_VERSION}`)
    await applyUiLanguage('zh-CN')
    const text = toErrorMessage(error)
    expect(text).toContain(`${zh} OpenCove 0.5.3。`)
    expect(text).toContain(`当前 OpenCove 是 ${OWN_VERSION}`)
    expect(text).not.toContain('{{')
    expect(toErrorMessage(unsupportedWorkerError(worker, null))).toContain('（未知版本）')
  })

  it.each([
    ['en', 'Storage is unavailable; changes will not be saved.'],
    ['zh-CN', '存储不可用；更改将不会被保存。'],
  ] as const)('says in %s that nothing will be saved', async (language, text) => {
    await applyUiLanguage(language)
    const error = createAppError('persistence.unavailable')
    // The sidebar gets the descriptor, a failed action the error.
    expect([toErrorMessage(error), toErrorMessage(error.toDescriptor())]).toEqual([text, text])
  })

  it('calls a Worker that was not reached unavailable, and the action failed', async () => {
    const error = createAppError('worker.unavailable')
    const failed = (message: string) => `It failed: ${message}`
    await applyUiLanguage('en')
    expect(toErrorMessage(error)).toBe('Worker is unavailable.')
    expect(toFailureMessage(error, failed)).toBe('It failed: Worker is unavailable.')
    await applyUiLanguage('zh-CN')
    expect(toErrorMessage(error)).toBe('Worker 不可用。')
  })

  it('does not call a launch failed whose commit could not be confirmed', async () => {
    await applyUiLanguage('en')
    const error = createAppError('agent.managed_launch_commit_failed')
    expect(toFailureMessage(error, message => `Agent launch failed: ${message}`)).toBe(
      'The agent launch could not be confirmed. Check the session before trying again.',
    )
  })
})
