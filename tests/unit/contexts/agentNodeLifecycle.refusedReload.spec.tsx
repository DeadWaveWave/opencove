import React from 'react'
import { act, render, screen } from '@testing-library/react'
import type { Node } from '@xyflow/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { translate } from '@app/renderer/i18n'
import { DEFAULT_AGENT_ENV_BY_PROVIDER } from '../../../src/contexts/settings/domain/agentEnv'
import { TerminalNodeNotices } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/TerminalNodeNotices'
import { useWorkspaceCanvasAgentNodeLifecycle } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useAgentNodeLifecycle'
import type { TerminalNodeData } from '../../../src/contexts/workspace/presentation/renderer/types'
import { readAgentReloadOutcome } from '../../../src/contexts/workspace/presentation/renderer/utils/agentReloadRequests'
import { hostsRunningAgent } from '../../../src/contexts/workspace/domain/workspaceNodeRuntimeStatus'
import { createAppError } from '../../../src/shared/errors/appError'
import { RendererTransportError } from '../../../src/shared/errors/rendererTransportError'
import { unknownOutcomeDetails } from '../../../src/shared/errors/unknownOutcome'
import { createAgentSettingsReader } from '../../support/agentSettingsReader'
import {
  createCanvasDocumentHarness,
  renderInCanvasDocument,
} from '../../support/canvasDocumentHarness'

// A reload that did not begin leaves the agent as it was, and the window says so. What became of a
// request without an answer is not known, and the window says that instead.

const NODE_ID = 'agent-1'
const BINDING = {
  nodeId: NODE_ID,
  activationId: 'owned',
  runtimeSessionId: 'session-old',
  tuple: { resumeSessionId: 'conversation-1', resumeSessionIdVerified: true },
  nodeSeen: true,
  bindingRevision: 1,
  observedRevision: 1,
}
const ENDED_BINDING = { ...BINDING, activationId: 'ended', runtimeSessionId: null }

function agentNode(agent: Partial<NonNullable<TerminalNodeData['agent']>>): Node<TerminalNodeData> {
  return {
    id: NODE_ID,
    position: { x: 0, y: 0 },
    data: {
      kind: 'agent',
      sessionId: 'session-old',
      title: 'Agent',
      width: 600,
      height: 400,
      status: 'running',
      startedAt: null,
      endedAt: null,
      exitCode: null,
      lastError: null,
      scrollback: null,
      workerBinding: { endpointId: 'local', mountId: null },
      agent: {
        provider: 'codex',
        prompt: '',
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
        ...agent,
      },
      task: null,
      note: null,
      image: null,
      document: null,
      website: null,
    },
  }
}

const kill = vi.fn<(input: { sessionId: string }) => Promise<void>>()
const launch = vi.fn<() => Promise<unknown>>()
const readBinding = vi.fn<() => Promise<unknown>>()

beforeEach(() => {
  kill.mockReset().mockResolvedValue(undefined)
  launch.mockReset().mockRejectedValue(new Error('not expected'))
  readBinding.mockReset().mockResolvedValue(BINDING)
  window.opencoveApi = {
    controlSurface: {
      invoke: vi.fn(async (request: { id: string }) => {
        if (request.id === 'mount.list') {
          return { mounts: [] }
        }
        if (request.id === 'node.managedClaudeBinding') {
          return {
            managedClaudeBinding: await readBinding(),
            retired: false,
            executionDirectory: '/repo',
          }
        }
        return await launch()
      }),
    },
    agent: { launch },
    pty: { kill },
  } as unknown as typeof window.opencoveApi
})

async function reload(node: Node<TerminalNodeData>): Promise<TerminalNodeData> {
  const harness = createCanvasDocumentHarness({
    workspaceId: 'project',
    nodes: [node],
    spaces: [],
  })
  const view = renderInCanvasDocument(
    () =>
      useWorkspaceCanvasAgentNodeLifecycle({
        workspaceId: 'project',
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
    { workspaceId: () => 'project' },
  )
  await act(async () => {
    await view.result.current.reloadAgentNode(NODE_ID)
  })
  return harness.readStoreDocument().nodes[0]!.data
}

function showNotice(data: TerminalNodeData): void {
  render(
    <TerminalNodeNotices
      isAgentNode
      t={translate}
      sessionId={data.sessionId}
      isAgentRunning={hostsRunningAgent(data)}
      lastError={data.lastError}
      recoveryIssue={data.recoveryIssue ?? null}
      approvalFolder={null}
      onReloadSession={async () => undefined}
    />,
  )
}

const rejectedLaunch = (reason: string) =>
  createAppError('agent.managed_launch_rejected', { details: { nodeId: NODE_ID, reason } })

describe('a reload that was refused before the session ended', () => {
  it.each([
    {
      name: 'who owns the conversation could not be read',
      agent: { provider: 'claude-code' as const },
      arrange: () => readBinding.mockRejectedValue(createAppError('persistence.unavailable')),
    },
    {
      name: 'there is no conversation to resume and no prompt to start with',
      agent: { resumeSessionId: null, resumeSessionIdVerified: false },
      arrange: () => undefined,
    },
    {
      name: 'the session could not be ended',
      agent: {},
      arrange: () => kill.mockRejectedValue(createAppError('terminal.kill_failed')),
    },
    {
      name: 'its Worker refused the launch before it ended the session',
      agent: { provider: 'claude-code' as const },
      arrange: () => launch.mockRejectedValue(rejectedLaunch('resumeUnavailable')),
    },
  ])('says that the session goes on: $name', async ({ agent, arrange }) => {
    arrange()
    const data = await reload(agentNode(agent))
    expect(data).toMatchObject({ sessionId: 'session-old', status: 'running', endedAt: null })
    expect(data.lastError).toBeTruthy()
    // `opencove agent restart` still ends with the reason.
    expect(readAgentReloadOutcome({ data })).toEqual({ ok: false, message: data.lastError })

    showNotice(data)
    expect(screen.getByText('The agent was not reloaded')).toBeVisible()
    expect(screen.getByText('Its session goes on.')).toBeVisible()
    expect(screen.getByText(data.lastError!)).toBeVisible()
    expect(screen.queryByText('The agent could not start')).toBeNull()
    expect(screen.queryByTestId('terminal-node-agent-error-retry')).toBeNull()
  })
})

describe('a reload whose session ended and that started no other', () => {
  it.each([
    {
      name: 'this window ended it',
      agent: {},
      arrange: () => launch.mockRejectedValue(createAppError('agent.launch_failed')),
    },
    {
      name: 'its Worker ended it',
      agent: { provider: 'claude-code' as const },
      arrange: () => {
        launch.mockRejectedValue(rejectedLaunch('superseded'))
        readBinding.mockResolvedValueOnce(BINDING).mockResolvedValueOnce(BINDING)
        readBinding.mockResolvedValue(ENDED_BINDING)
      },
    },
  ])('says that the agent could not start: $name', async ({ agent, arrange }) => {
    arrange()
    const data = await reload(agentNode(agent))
    expect(data).toMatchObject({ status: 'failed', recoveryIssue: null })
    showNotice(data)
    expect(screen.getByText('The agent could not start')).toBeVisible()
    expect(screen.getByTestId('terminal-node-agent-error-retry')).toBeVisible()
  })
})

describe('a reload with a request that got no answer', () => {
  const outcome = 'OpenCove got no clear answer. The change may have been made'
  const lostBehindHome = (code: 'worker.unavailable' | 'terminal.kill_failed') =>
    createAppError(code, { details: unknownOutcomeDetails('home_to_worker') })

  it.each([
    {
      name: 'the start of the new session, on another Worker',
      arrange: () => launch.mockRejectedValue(lostBehindHome('worker.unavailable')),
      expected: { sessionId: '', status: 'standby' },
    },
    {
      name: 'the start of the new session, on this Worker',
      arrange: () => launch.mockRejectedValue(new RendererTransportError()),
      expected: { sessionId: '', status: 'standby' },
    },
    {
      name: 'the end of the old session',
      arrange: () => kill.mockRejectedValue(lostBehindHome('terminal.kill_failed')),
      expected: { sessionId: 'session-old', status: 'running' },
    },
  ])('does not know whether the agent runs: $name', async ({ arrange, expected }) => {
    arrange()
    const data = await reload(agentNode({}))
    expect(data).toMatchObject({ ...expected, recoveryIssue: 'session_unconfirmed' })
    expect(data.lastError).toContain(outcome)
    expect(readAgentReloadOutcome({ data })).toBeNull()

    showNotice(data)
    expect(screen.getByText('It is not known whether the agent is running')).toBeVisible()
    expect(screen.queryByText('Its session goes on.')).toBeNull()
    // The text says to check first; after that, only this button starts the agent again.
    expect(screen.getByTestId('terminal-node-agent-error-retry')).toBeVisible()
  })
})
