import { act } from '@testing-library/react'
import type { Node } from '@xyflow/react'
import { describe, expect, it, vi } from 'vitest'
import { placePreparedNode } from '../../../src/app/renderer/shell/hooks/placePreparedNode'
import { mergeHydratedNode } from '../../../src/app/renderer/shell/hooks/useHydrateAppState.helpers'
import { DEFAULT_AGENT_ENV_BY_PROVIDER } from '../../../src/contexts/settings/domain/agentEnv'
import { useWorkspaceCanvasAgentNodeLifecycle } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useAgentNodeLifecycle'
import type { TerminalNodeData } from '../../../src/contexts/workspace/presentation/renderer/types'
import { createAgentSettingsReader } from '../../support/agentSettingsReader'
import {
  CANVAS_DOCUMENT_WORKSPACE_ID,
  createCanvasDocumentHarness,
  renderInCanvasDocument,
} from '../../support/canvasDocumentHarness'

/** As the hydration leaves it while the Worker prepares its session. */
const agent = {
  id: 'agent-1',
  position: { x: 0, y: 0 },
  data: {
    kind: 'agent',
    sessionId: '',
    runtimeSessionBinding: { phase: 'preparing', sessionId: 'before' },
    title: 'Agent',
    width: 600,
    height: 400,
    status: 'running',
    startedAt: null,
    endedAt: null,
    exitCode: null,
    lastError: null,
    scrollback: null,
    agent: {
      provider: 'codex',
      prompt: 'fixture',
      model: null,
      effectiveModel: null,
      launchMode: 'resume',
      resumeSessionId: 'conversation-1',
      resumeSessionIdVerified: true,
      executionDirectory: '/repo',
      expectedDirectory: '/repo',
      directoryMode: 'workspace',
      customDirectory: null,
      shouldCreateDirectory: false,
      taskId: null,
    },
    task: null,
    note: null,
    image: null,
  },
} as unknown as Node<TerminalNodeData>

type LaunchAnswer = 'started' | 'unanswered' | 'refused'

const launchErrors = {
  unanswered: {
    code: 'worker.unavailable',
    details: { outcome: 'unknown', lostAnswer: 'home_to_worker' },
  },
  refused: { code: 'agent.launch_failed' },
}

/** Reloads the window while the Worker restores it; a restored session arrives before the answer. */
async function reloadWhileRestored(launchAnswer: LaunchAnswer) {
  const harness = createCanvasDocumentHarness({ nodes: [agent] })
  const launched = Promise.withResolvers<unknown>()
  const kill = vi.fn(async (_input: { sessionId: string }) => undefined)
  const launch = vi.fn(() => launched.promise)
  window.opencoveApi = { agent: { launch }, pty: { kill } } as unknown as typeof window.opencoveApi
  const view = renderInCanvasDocument(() =>
    useWorkspaceCanvasAgentNodeLifecycle({
      workspaceId: CANVAS_DOCUMENT_WORKSPACE_ID,
      workspacePath: '/repo',
      bumpAgentLaunchToken: () => 1,
      isAgentLaunchTokenCurrent: () => true,
      readAgentSettings: createAgentSettingsReader({
        agentFullAccess: true,
        codexReuseRunningAppServer: false,
        defaultTerminalProfileId: null,
        terminalFontSize: 13,
        agentEnvByProvider: DEFAULT_AGENT_ENV_BY_PROVIDER,
      }),
      readTerminalDisplayCalibration: () => null,
    }),
  )

  let reload!: Promise<unknown>
  await act(async () => {
    reload = view.result.current.reloadAgentNode(agent.id)
    await vi.waitFor(() => expect(launch).toHaveBeenCalledTimes(1))
  })
  await act(async () => {
    await placePreparedNode({
      workspaceId: CANVAS_DOCUMENT_WORKSPACE_ID,
      prepared: {
        ...agent,
        data: {
          ...agent.data,
          sessionId: 'restored',
          runtimeSessionBinding: { phase: 'publishing', sessionId: 'restored' },
          lastError: null,
        },
      },
      canTake: ({ data }) => data.sessionId === '',
      merge: mergeHydratedNode,
    })
    if (launchAnswer === 'started') {
      launched.resolve({ sessionId: 'reloaded', profileId: null, effectiveModel: null })
    } else {
      launched.reject(launchErrors[launchAnswer])
    }
    await reload
  })
  return {
    ended: kill.mock.calls.map(([input]) => input.sessionId),
    data: harness.readStoreDocument().nodes[0].data,
  }
}

describe('an agent window that is reloaded while its session is restored', () => {
  it('ends the restored session when the reloaded one takes its place', async () => {
    const { ended, data } = await reloadWhileRestored('started')

    expect(data.sessionId).toBe('reloaded')
    expect(ended).toEqual(['restored'])
  })

  it('keeps the restored session when the reload gets no answer', async () => {
    const { ended, data } = await reloadWhileRestored('unanswered')

    expect(data).toMatchObject({ sessionId: 'restored', recoveryIssue: 'session_unconfirmed' })
    expect(ended).toEqual([])
  })

  it('keeps the restored session running when the reload is refused', async () => {
    const { ended, data } = await reloadWhileRestored('refused')

    expect(data).toMatchObject({ sessionId: 'restored', status: 'running', endedAt: null })
    expect(data.lastError).toBeTruthy()
    expect(ended).toEqual([])
  })
})
