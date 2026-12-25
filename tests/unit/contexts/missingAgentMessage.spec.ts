import { afterEach, describe, expect, it } from 'vitest'
import { applyUiLanguage } from '../../../src/app/renderer/i18n'
import { toErrorMessage as toShellErrorMessage } from '../../../src/app/renderer/shell/utils/format'
import { toErrorMessage as toCanvasErrorMessage } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/helpers'
import { createAppError, OpenCoveAppError } from '../../../src/shared/errors/appError'
import { toRendererAppErrorDescriptor } from '../../../src/shared/errors/rendererAppError'

/** What reaches the window of an error thrown where the agent is started. */
function received(details: Record<string, unknown>): OpenCoveAppError {
  return new OpenCoveAppError(
    toRendererAppErrorDescriptor(createAppError('agent.launch_failed', { details })),
  )
}

describe('an agent whose program is missing', () => {
  afterEach(async () => {
    await applyUiLanguage('en')
  })

  it.each([
    [
      'en',
      'Codex was not found. Install it, or choose another agent in Settings → Agent.',
      'Its program was not found. Install it, or choose another agent in Settings → Agent.',
    ],
    [
      'zh-CN',
      '没有找到 Codex。请先安装它，或在「设置 → Agent」中改用其他 Agent。',
      '没有找到它的程序。请先安装它，或在「设置 → Agent」中改用其他 Agent。',
    ],
  ] as const)('is named, with the ways out, in %s', async (language, named, unnamed) => {
    await applyUiLanguage(language)
    for (const toErrorMessage of [toCanvasErrorMessage, toShellErrorMessage]) {
      const reason = 'executable_not_found'
      expect(toErrorMessage(received({ reason, provider: 'codex', command: 'codex' }))).toBe(named)
      expect(toErrorMessage(received({ reason, provider: '/home/me/secret' }))).toBe(unnamed)
      expect(toErrorMessage(received({ reason: 'other', provider: 'codex' }))).not.toContain(
        'Codex',
      )
    }
  })

  it('carries only the reason and the agent out of the main process', () => {
    expect(
      received({ reason: 'executable_not_found', provider: 'codex', command: '/home/me/codex' })
        .details,
    ).toEqual({ reason: 'executable_not_found', provider: 'codex' })
  })
})
