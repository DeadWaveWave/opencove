import React from 'react'
import { act, render, screen } from '@testing-library/react'
import type { Node } from '@xyflow/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { translate } from '@app/renderer/i18n'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import { TerminalNodeNotices } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/TerminalNodeNotices'
import { useWorkspaceCanvasLaunchFeatures } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useCanvasLaunchFeatures'
import type {
  TerminalNodeData,
  WorkspaceSpaceState,
} from '../../../src/contexts/workspace/presentation/renderer/types'
import { handleAgentReloadRequest } from '../../../src/contexts/workspace/presentation/renderer/utils/agentReloadRequests'
import { hostsRunningAgent } from '../../../src/contexts/workspace/domain/workspaceNodeRuntimeStatus'
import type { WindowIntentOutcome } from '../../../src/shared/contracts/dto/windowIntent'
import { createAppError } from '../../../src/shared/errors/appError'
import { RendererTransportError } from '../../../src/shared/errors/rendererTransportError'
import { unknownOutcomeDetails } from '../../../src/shared/errors/unknownOutcome'
import { agentSettingsProps } from '../../support/agentSettingsReader'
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
const mounts = vi.fn<() => Promise<unknown[]>>()

beforeEach(() => {
  kill.mockReset().mockResolvedValue(undefined)
  launch.mockReset().mockRejectedValue(new Error('not expected'))
  readBinding.mockReset().mockResolvedValue(BINDING)
  mounts.mockReset().mockResolvedValue([])
  window.opencoveApi = {
    controlSurface: {
      invoke: vi.fn(async (request: { id: string }) => {
        if (request.id === 'mount.list') {
          return { mounts: await mounts() }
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

function openCanvas(node: Node<TerminalNodeData>, spaces: WorkspaceSpaceState[] = []) {
  const document = createCanvasDocumentHarness({ workspaceId: 'project', nodes: [node], spaces })
  const settings = agentSettingsProps({ ...DEFAULT_AGENT_SETTINGS, defaultTerminalProfileId: null })
  const nodeStore = {
    bumpAgentLaunchToken: () => 1,
    isAgentLaunchTokenCurrent: () => true,
    createNodeForSession: vi.fn(),
    createTaskNode: vi.fn(),
    closeNode: vi.fn(),
    createRoleNode: vi.fn(),
    updateRoleInput: vi.fn(),
    appendRoleRunRecord: vi.fn(),
  }
  const { result } = renderInCanvasDocument(
    () =>
      useWorkspaceCanvasLaunchFeatures({
        config: { workspaceId: 'project', workspacePath: '/repo', ...settings },
        nodeStore,
      }),
    { workspaceId: 'project' },
  )
  return { agentSupport: () => result.current.agentSupport, data: () => readData(document) }
}

const readData = (document: ReturnType<typeof createCanvasDocumentHarness>): TerminalNodeData =>
  document.readStoreDocument().nodes[0]!.data

/** What `opencove agent restart` learns from this window, or null when the window reports nothing. */
async function reload(
  node: Node<TerminalNodeData>,
  ...spaces: WorkspaceSpaceState[]
): Promise<{ data: TerminalNodeData; reported: WindowIntentOutcome | null }> {
  const canvas = openCanvas(node, spaces)
  const complete = vi.fn<(...input: [string, string, WindowIntentOutcome]) => Promise<void>>()
  complete.mockResolvedValue(undefined)
  await act(async () => {
    await handleAgentReloadRequest(
      { requestId: 'request', projectId: 'project', nodeId: NODE_ID, revision: 0 },
      {
        claim: async () => ({ granted: true, nodeId: NODE_ID, claimId: 'claim' }),
        decline: async () => undefined,
        complete,
        appliedRevision: () => 0,
      },
    )
  })
  return { data: canvas.data(), reported: complete.mock.calls[0]?.[2] ?? null }
}

function showNotice(data: TerminalNodeData) {
  return render(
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
    const { data, reported } = await reload(agentNode(agent))
    expect(data).toMatchObject({ sessionId: 'session-old', status: 'running', endedAt: null })
    expect(data.lastError).toBeTruthy()
    expect(reported).toEqual({ ok: false, message: data.lastError })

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
    const { data } = await reload(agentNode(agent))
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
    const { data, reported } = await reload(agentNode({}))
    expect(data).toMatchObject({ ...expected, recoveryIssue: 'session_unconfirmed' })
    expect(data.lastError).toContain(outcome)
    expect(reported).toBeNull()

    showNotice(data)
    expect(screen.getByText('It is not known whether the agent is running')).toBeVisible()
    expect(screen.queryByText('Its session goes on.')).toBeNull()
    // The text says to check first; after that, only this button starts the agent again.
    expect(screen.getByTestId('terminal-node-agent-error-retry')).toBeVisible()
  })
})

describe('an agent of which an earlier request got no answer', () => {
  const unconfirmed = (agent: Partial<NonNullable<TerminalNodeData['agent']>>) => {
    const node = agentNode(agent)
    return {
      ...node,
      data: {
        ...node.data,
        sessionId: '',
        status: 'standby' as const,
        lastError: 'no clear answer',
        recoveryIssue: 'session_unconfirmed' as const,
      },
    }
  }

  it('gives the reason of a reload that was refused, and is still not known to run', async () => {
    const node = unconfirmed({ resumeSessionId: null, resumeSessionIdVerified: false })
    const { data, reported } = await reload(node)
    expect(launch).not.toHaveBeenCalled()
    expect(data).toMatchObject({ sessionId: '', recoveryIssue: 'session_unconfirmed' })
    expect(reported).toEqual({ ok: false, message: 'Agent prompt cannot be empty.' })
  })

  it('stays unknown when the reload gets no answer either', async () => {
    launch.mockRejectedValue(new RendererTransportError())
    expect((await reload(unconfirmed({}))).reported).toBeNull()
  })
})

describe('a window that opened with a folder outside its location', () => {
  // The Space can hold no window there, or only this window's own folder is elsewhere.
  it.each(['/elsewhere', '/srv/repo'])('says why once after a reload (Space: %s)', async path => {
    mounts.mockResolvedValue([
      { mountId: 'on-worker', endpointId: 'worker', rootPath: '/srv/repo', name: 'repo' },
    ])
    const node = agentNode({})
    Object.assign(node.data, {
      sessionId: '',
      status: 'standby',
      workerBinding: null,
      recoveryIssue: 'space_outside_worker_mount',
    })
    const opened = showNotice(node.data)
    expect(screen.getByText(translate('messages.spaceOutsideWorkerMount'))).toBeVisible()
    opened.unmount()

    const { data } = await reload(node, {
      id: 'space',
      name: 'Space',
      directoryPath: path,
      targetMountId: 'on-worker',
      labelColor: null,
      nodeIds: [NODE_ID],
      rect: null,
    })
    expect(launch).not.toHaveBeenCalled()
    expect(data).toMatchObject({ recoveryIssue: 'space_outside_worker_mount' })
    showNotice(data)
    expect(screen.getByText('The agent could not start')).toBeVisible()
    expect(screen.getAllByText(/ is outside the /)).toHaveLength(1)
  })

  it('keeps saying where it is when a reload is refused for another reason', async () => {
    const node = agentNode({ resumeSessionId: null, resumeSessionIdVerified: false })
    Object.assign(node.data, {
      sessionId: '',
      status: 'standby',
      workerBinding: null,
      recoveryIssue: 'space_outside_worker_mount',
    })
    const { data } = await reload(node)
    expect(data.lastError).toBe('Agent prompt cannot be empty.')
    showNotice(data)
    expect(screen.getByText('Agent prompt cannot be empty.')).toBeVisible()
    expect(screen.getByText(translate('messages.spaceOutsideWorkerMount'))).toBeVisible()
  })
})

describe('a switch to another session with a request that got no answer', () => {
  it('rejects with that, not with a session that was not opened', async () => {
    const lost = createAppError('worker.unavailable', {
      details: unknownOutcomeDetails('home_to_worker'),
    })
    launch.mockRejectedValue(lost)
    const canvas = openCanvas(agentNode({}))
    await act(async () => {
      await expect(
        canvas.agentSupport().switchAgentNodeSession(NODE_ID, {
          provider: 'codex',
          sessionId: 'conversation-2',
          cwd: '/repo',
          startedAt: null,
          updatedAt: null,
          title: 'Other',
          source: 'codex-file',
        }),
      ).rejects.toBe(lost)
    })
    expect(canvas.data()).toMatchObject({ recoveryIssue: 'session_unconfirmed' })
  })
})
