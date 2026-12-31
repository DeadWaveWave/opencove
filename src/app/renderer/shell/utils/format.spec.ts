import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_UI_LANGUAGE } from '@contexts/settings/domain/agentSettings'
import { applyUiLanguage } from '@app/renderer/i18n'
import { toErrorMessage as toCanvasErrorMessage } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/helpers'
import { createAppError } from '@shared/errors/appError'
import { toAgentNodeTitle, toErrorMessage, toRelativeTime } from './format'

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

  it('says in both languages that a file is too large (#999)', async () => {
    const descriptor = {
      code: 'filesystem.read_file_bytes_failed',
      params: { reason: 'too_large' },
    } as const
    await applyUiLanguage('en')
    expect(toErrorMessage(descriptor)).toBe('This file is too large to open here.')
    await applyUiLanguage('zh-CN')
    expect(toErrorMessage(createAppError(descriptor))).toBe('此文件过大，无法在此打开。')
    expect(toCanvasErrorMessage(descriptor)).toBe('此文件过大，无法在此打开。')
  })
})
