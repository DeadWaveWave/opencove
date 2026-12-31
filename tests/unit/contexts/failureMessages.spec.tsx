import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyUiLanguage } from '../../../src/app/renderer/i18n'
import { createTerminalNodeAtFlowPosition } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useInteractions.paneNodeCreation'
import { useCreateEmptySpace } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useSpaces.createEmptySpace'
import { DEFAULT_UI_LANGUAGE } from '../../../src/contexts/settings/domain/agentSettings'
import { createAppError } from '../../../src/shared/errors/appError'
import { RendererTransportError } from '../../../src/shared/errors/rendererTransportError'
import { unknownOutcomeDetails } from '../../../src/shared/errors/unknownOutcome'
import {
  createCanvasDocumentHarness,
  renderInCanvasDocument,
} from '../../support/canvasDocumentHarness'

// What the window says when an action fails: one statement, in the language of the user.

const UNKNOWN = {
  en: 'OpenCove got no clear answer. The change may have been made: check before you repeat it.',
  'zh-CN': '未收到明确答复。更改可能已经生效：请先确认，再决定是否重复操作。',
}
const onShowMessage = vi.fn()

beforeEach(() => {
  onShowMessage.mockClear()
})
afterEach(async () => {
  vi.unstubAllGlobals()
  await applyUiLanguage(DEFAULT_UI_LANGUAGE)
})

function stubMounts(answer: () => Promise<unknown>) {
  vi.stubGlobal('opencoveApi', {
    controlSurface: { invoke: vi.fn(answer) },
    pty: { spawn: vi.fn() },
  })
}

async function startTerminal(spawnError: Error) {
  vi.stubGlobal('opencoveApi', {
    pty: { spawn: vi.fn().mockRejectedValue(spawnError) },
    controlSurface: { invoke: vi.fn().mockResolvedValue({ mounts: [] }) },
  })
  const { readStoreDocument } = createCanvasDocumentHarness({ workspaceId: 'project' })
  await createTerminalNodeAtFlowPosition({
    anchor: { x: 0, y: 0 },
    workspaceId: 'project',
    workspacePath: '/repo',
    defaultTerminalProfileId: null,
    standardWindowSizeBucket: 'regular',
    readDocument: readStoreDocument,
    updateCanvasDocument: vi.fn(),
    updateSpaces: vi.fn(),
    createNodeForSession: vi.fn(),
    onShowMessage,
  })
}

describe('a terminal that is started from the canvas', () => {
  it.each(['en', 'zh-CN'] as const)(
    'is not called failed when it is not known whether it started: %s',
    async language => {
      await applyUiLanguage(language)
      await startTerminal(new RendererTransportError())
      await startTerminal(
        createAppError('worker.unavailable', { details: unknownOutcomeDetails('home_to_worker') }),
      )
      expect(onShowMessage.mock.calls).toEqual([
        [UNKNOWN[language], 'error'],
        [UNKNOWN[language], 'error'],
      ])
    },
  )

  it('is called failed, with the reason, when it certainly did not start', async () => {
    await applyUiLanguage('zh-CN')
    await startTerminal(createAppError('worker.unavailable'))
    expect(onShowMessage).toHaveBeenCalledExactlyOnceWith('终端启动失败：Worker 不可用。', 'error')
  })
})

describe('a Space that is created on the canvas', () => {
  it('says in the language of the user why the mounts are not known', async () => {
    await applyUiLanguage('zh-CN')
    stubMounts(() => Promise.reject(createAppError('worker.request_timeout')))
    createCanvasDocumentHarness({ workspaceId: 'project' })
    const { result } = renderInCanvasDocument(
      () =>
        useCreateEmptySpace({
          workspaceId: 'project',
          workspacePath: '/repo',
          standardWindowSizeBucket: 'regular',
          onShowMessage,
          resolveDefaultSpaceName: () => 'Space 1',
        }),
      { workspaceId: 'project' },
    )
    await act(async () => {
      await result.current({ x: 0, y: 0 })
    })
    expect(onShowMessage).toHaveBeenCalledExactlyOnceWith(
      '加载 mounts 失败：Worker 未在规定时间内响应。请重试，或检查与它的连接。',
      'error',
    )
  })
})
