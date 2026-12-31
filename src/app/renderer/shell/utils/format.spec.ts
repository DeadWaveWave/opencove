import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_UI_LANGUAGE } from '@contexts/settings/domain/agentSettings'
import { applyUiLanguage } from '@app/renderer/i18n'
import { toErrorMessage as toCanvasErrorMessage } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/helpers'
import { createAppError } from '@shared/errors/appError'
import { toAgentNodeTitle, toErrorMessage, toRelativeTime } from './format'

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
    expect([toErrorMessage(descriptor), toCanvasErrorMessage(createAppError(descriptor))]).toEqual([
      en,
      en,
    ])
    await applyUiLanguage('zh-CN')
    expect([toErrorMessage(createAppError(descriptor)), toCanvasErrorMessage(descriptor)]).toEqual([
      zh,
      zh,
    ])
  })
})
