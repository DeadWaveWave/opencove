import React, { useState } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import { installMockStorage } from '../../support/persistenceTestStorage'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
})

function createPersistedState({
  prompt,
  status,
  startedAt,
  profileId = null,
  terminalGeometry,
}: {
  prompt: string
  status: 'running' | 'standby'
  startedAt: string
  profileId?: string | null
  terminalGeometry?: { cols: number; rows: number }
}) {
  return {
    activeWorkspaceId: 'workspace-1',
    workspaces: [
      {
        id: 'workspace-1',
        name: 'Workspace 1',
        path: '/tmp/workspace-1',
        viewport: { x: 0, y: 0, zoom: 1 },
        isMinimapVisible: false,
        spaces: [],
        activeSpaceId: null,
        nodes: [
          {
            id: 'agent-node-1',
            title: 'codex · gpt-5.2-codex',
            position: { x: 0, y: 0 },
            width: 520,
            height: 360,
            kind: 'agent',
            status,
            startedAt,
            endedAt: null,
            exitCode: null,
            lastError: null,
            scrollback: null,
            profileId,
            ...(terminalGeometry ? { terminalGeometry } : {}),
            agent: {
              provider: 'codex',
              prompt,
              model: 'gpt-5.2-codex',
              effectiveModel: 'gpt-5.2-codex',
              launchMode: 'new',
              resumeSessionId: 'stale-codex-session',
              executionDirectory: '/tmp/workspace-1/agent',
              expectedDirectory: '/tmp/workspace-1/agent',
              directoryMode: 'workspace',
              customDirectory: null,
              shouldCreateDirectory: false,
              taskId: null,
            },
            task: null,
          },
        ],
      },
    ],
    settings: {},
  }
}

function installMockApi({
  spawn,
  launch,
  resolveResumeSessionId = vi.fn(async () => ({ resumeSessionId: null })),
}: {
  spawn: ReturnType<typeof vi.fn>
  launch: ReturnType<typeof vi.fn>
  resolveResumeSessionId?: ReturnType<typeof vi.fn>
}) {
  Object.defineProperty(window, 'opencoveApi', {
    configurable: true,
    writable: true,
    value: {
      pty: {
        spawn,
      },
      agent: {
        launch,
        resolveResumeSessionId,
      },
    },
  })

  return { resolveResumeSessionId }
}

function createHarness(
  useHydrateAppStateHook: typeof import('../../../src/app/renderer/shell/hooks/useHydrateAppState').useHydrateAppState,
) {
  return function Harness() {
    const [_agentSettings, setAgentSettings] = useState(DEFAULT_AGENT_SETTINGS)
    const workspaces = useAppStore(state => state.workspaces)
    const activeWorkspaceId = useAppStore(state => state.activeWorkspaceId)

    const { isHydrated } = useHydrateAppStateHook({
      activeWorkspaceId,
      setAgentSettings,
    })

    const hydratedAgent = workspaces.find(workspace => workspace.id === 'workspace-1')?.nodes[0]

    return (
      <div>
        <div data-testid="active-workspace">{activeWorkspaceId ?? 'none'}</div>
        <div data-testid="hydrated">{String(isHydrated)}</div>
        <div data-testid="agent-session-id">{hydratedAgent?.data.sessionId ?? ''}</div>
        <div data-testid="agent-status">{hydratedAgent?.data.status ?? 'none'}</div>
        <div data-testid="agent-started-at">{hydratedAgent?.data.startedAt ?? 'none'}</div>
        <div data-testid="agent-resume-session-id">
          {hydratedAgent?.data.agent?.resumeSessionId ?? 'none'}
        </div>
        <div data-testid="agent-resume-session-verified">
          {String(hydratedAgent?.data.agent?.resumeSessionIdVerified ?? false)}
        </div>
      </div>
    )
  }
}

describe('useHydrateAppState agent session restore', () => {
  it('relaunches a blank persisted codex agent without a verified binding as a new session', async () => {
    const storage = installMockStorage()
    const originalStartedAt = '2026-03-08T09:00:00.000Z'

    storage.setItem(
      'opencove:m0:workspace-state',
      JSON.stringify(
        createPersistedState({
          prompt: '',
          status: 'standby',
          startedAt: originalStartedAt,
          profileId: 'wsl:Ubuntu',
        }),
      ),
    )

    const spawn = vi.fn(async () => {
      throw new Error('should not fallback to shell for blank agent relaunch')
    })
    const launch = vi.fn(async () => ({
      sessionId: 'relaunched-agent-session',
      provider: 'codex',
      command: 'codex',
      args: [],
      launchMode: 'new' as const,
      effectiveModel: 'gpt-5.2-codex',
      resumeSessionId: null,
    }))

    installMockApi({ spawn, launch })

    const { useHydrateAppState } =
      await import('../../../src/app/renderer/shell/hooks/useHydrateAppState')

    render(React.createElement(createHarness(useHydrateAppState)))

    await waitFor(() => {
      expect(screen.getByTestId('active-workspace')).toHaveTextContent('workspace-1')
    })

    await waitFor(() => {
      expect(screen.getByTestId('hydrated')).toHaveTextContent('true')
    })

    expect(launch).toHaveBeenCalledWith({
      canvasNodeId: 'agent-node-1',
      provider: 'codex',
      cwd: '/tmp/workspace-1/agent',
      profileId: 'wsl:Ubuntu',
      prompt: '',
      mode: 'new',
      model: 'gpt-5.2-codex',
      agentFullAccess: DEFAULT_AGENT_SETTINGS.agentFullAccess,
      codexReuseRunningAppServer: false,
      cols: 63,
      rows: 31,
    })
    expect(spawn).not.toHaveBeenCalled()
    expect(screen.getByTestId('agent-session-id')).toHaveTextContent('relaunched-agent-session')
    expect(screen.getByTestId('agent-status')).toHaveTextContent('standby')
    expect(screen.getByTestId('agent-started-at').textContent).not.toBe(originalStartedAt)
    expect(screen.getByTestId('agent-resume-session-id')).toHaveTextContent('none')
    expect(screen.getByTestId('agent-resume-session-verified')).toHaveTextContent('false')
  })

  it('hosts a shell for a prompted codex agent with no recoverable binding, without writing stopped', async () => {
    const storage = installMockStorage()

    storage.setItem(
      'opencove:m0:workspace-state',
      JSON.stringify(
        createPersistedState({
          prompt: 'implement login flow',
          status: 'running',
          startedAt: '2026-03-08T09:00:00.000Z',
        }),
      ),
    )

    const spawn = vi.fn(async () => ({ sessionId: 'spawned-agent-session' }))
    const launch = vi.fn(async () => {
      throw new Error('should not relaunch a prompted agent without a verified binding')
    })
    const resolveResumeSessionId = vi.fn(async () => ({ resumeSessionId: null }))

    installMockApi({ spawn, launch, resolveResumeSessionId })

    const { useHydrateAppState } =
      await import('../../../src/app/renderer/shell/hooks/useHydrateAppState')

    render(React.createElement(createHarness(useHydrateAppState)))

    await waitFor(() => {
      expect(screen.getByTestId('active-workspace')).toHaveTextContent('workspace-1')
    })

    await waitFor(() => {
      expect(screen.getByTestId('hydrated')).toHaveTextContent('true')
    })

    expect(resolveResumeSessionId).toHaveBeenCalledWith({
      provider: 'codex',
      cwd: '/tmp/workspace-1/agent',
      startedAt: '2026-03-08T09:00:00.000Z',
    })
    expect(launch).not.toHaveBeenCalled()
    expect(spawn).toHaveBeenCalledWith({
      canvasNodeId: 'agent-node-1',
      cwd: '/tmp/workspace-1/agent',
      profileId: undefined,
      cols: 63,
      rows: 31,
    })
    expect(screen.getByTestId('agent-session-id')).toHaveTextContent('spawned-agent-session')
    // `stopped` is written only by the Worker's recovery fallback; this local path keeps the status.
    expect(screen.getByTestId('agent-status')).toHaveTextContent('running')
    expect(screen.getByTestId('agent-resume-session-id')).toHaveTextContent('none')
    expect(screen.getByTestId('agent-resume-session-verified')).toHaveTextContent('false')
  })

  it('resumes a prompted codex agent when a pending binding can be resolved during hydration', async () => {
    const storage = installMockStorage()

    storage.setItem(
      'opencove:m0:workspace-state',
      JSON.stringify(
        createPersistedState({
          prompt: 'implement login flow',
          status: 'running',
          startedAt: '2026-03-08T09:00:00.000Z',
        }),
      ),
    )

    const spawn = vi.fn(async () => {
      throw new Error('should not fallback to shell when resume binding resolves')
    })
    const launch = vi.fn(async () => ({
      sessionId: 'resumed-agent-session',
      provider: 'codex',
      command: 'codex',
      args: ['resume'],
      launchMode: 'resume' as const,
      effectiveModel: 'gpt-5.2-codex',
      resumeSessionId: 'resolved-codex-session',
    }))
    const resolveResumeSessionId = vi.fn(async () => ({
      resumeSessionId: 'resolved-codex-session',
    }))

    installMockApi({ spawn, launch, resolveResumeSessionId })

    const { useHydrateAppState } =
      await import('../../../src/app/renderer/shell/hooks/useHydrateAppState')

    render(React.createElement(createHarness(useHydrateAppState)))

    await waitFor(() => {
      expect(screen.getByTestId('hydrated')).toHaveTextContent('true')
    })

    expect(resolveResumeSessionId).toHaveBeenCalledWith({
      provider: 'codex',
      cwd: '/tmp/workspace-1/agent',
      startedAt: '2026-03-08T09:00:00.000Z',
    })
    expect(launch).toHaveBeenCalledWith({
      canvasNodeId: 'agent-node-1',
      provider: 'codex',
      cwd: '/tmp/workspace-1/agent',
      profileId: null,
      prompt: 'implement login flow',
      mode: 'resume',
      model: 'gpt-5.2-codex',
      resumeSessionId: 'resolved-codex-session',
      agentFullAccess: DEFAULT_AGENT_SETTINGS.agentFullAccess,
      codexReuseRunningAppServer: false,
      cols: 63,
      rows: 31,
    })
    expect(spawn).not.toHaveBeenCalled()
    expect(screen.getByTestId('agent-session-id')).toHaveTextContent('resumed-agent-session')
    expect(screen.getByTestId('agent-status')).toHaveTextContent('standby')
    expect(screen.getByTestId('agent-resume-session-id')).toHaveTextContent(
      'resolved-codex-session',
    )
    expect(screen.getByTestId('agent-resume-session-verified')).toHaveTextContent('true')
  })

  it('falls back to the agent execution directory when resume restore fails', async () => {
    const storage = installMockStorage()

    storage.setItem(
      'opencove:m0:workspace-state',
      JSON.stringify(
        createPersistedState({
          prompt: 'recover login flow',
          status: 'running',
          startedAt: '2026-03-08T09:00:00.000Z',
          profileId: 'wsl:Ubuntu',
        }),
      ),
    )

    const spawn = vi.fn(async () => ({
      sessionId: 'fallback-shell-session',
      profileId: 'wsl:Ubuntu',
      runtimeKind: 'wsl' as const,
    }))
    const launch = vi.fn(async () => {
      throw new Error('resume failed')
    })
    const resolveResumeSessionId = vi.fn(async () => ({
      resumeSessionId: 'resolved-codex-session',
    }))

    installMockApi({ spawn, launch, resolveResumeSessionId })

    const { useHydrateAppState } =
      await import('../../../src/app/renderer/shell/hooks/useHydrateAppState')

    render(React.createElement(createHarness(useHydrateAppState)))

    await waitFor(() => {
      expect(screen.getByTestId('hydrated')).toHaveTextContent('true')
    })

    expect(launch).toHaveBeenCalledWith({
      canvasNodeId: 'agent-node-1',
      provider: 'codex',
      cwd: '/tmp/workspace-1/agent',
      profileId: 'wsl:Ubuntu',
      prompt: 'recover login flow',
      mode: 'resume',
      model: 'gpt-5.2-codex',
      resumeSessionId: 'resolved-codex-session',
      agentFullAccess: DEFAULT_AGENT_SETTINGS.agentFullAccess,
      codexReuseRunningAppServer: false,
      cols: 63,
      rows: 31,
    })
    expect(spawn).toHaveBeenCalledWith({
      canvasNodeId: 'agent-node-1',
      cwd: '/tmp/workspace-1/agent',
      profileId: 'wsl:Ubuntu',
      cols: 63,
      rows: 31,
    })
    expect(screen.getByTestId('agent-session-id')).toHaveTextContent('fallback-shell-session')
    expect(screen.getByTestId('agent-status')).toHaveTextContent('failed')
  })
  async function hydrateShellForPromptedAgent(options: {
    terminalGeometry?: { cols: number; rows: number }
    terminalFontSize?: number
  }) {
    const storage = installMockStorage()
    storage.setItem(
      'opencove:m0:workspace-state',
      JSON.stringify(
        createPersistedState({
          prompt: 'implement login flow',
          status: 'running',
          startedAt: '2026-03-08T09:00:00.000Z',
          terminalGeometry: options.terminalGeometry,
        }),
      ),
    )
    if (options.terminalFontSize) {
      useAppStore.setState({
        agentSettings: { ...DEFAULT_AGENT_SETTINGS, terminalFontSize: options.terminalFontSize },
      })
    }
    const spawn = vi.fn(async () => ({ sessionId: 'spawned-agent-session' }))
    installMockApi({ spawn, launch: vi.fn() })

    const { useHydrateAppState } =
      await import('../../../src/app/renderer/shell/hooks/useHydrateAppState')
    render(React.createElement(createHarness(useHydrateAppState)))
    await waitFor(() => {
      expect(screen.getByTestId('hydrated')).toHaveTextContent('true')
    })
    return spawn
  }

  it('hosts the agent shell at the persisted terminal geometry instead of the frame estimate (#905)', async () => {
    const spawn = await hydrateShellForPromptedAgent({ terminalGeometry: { cols: 101, rows: 33 } })

    expect(spawn).toHaveBeenCalledWith(expect.objectContaining({ cols: 101, rows: 33 }))
  })

  it('scales the agent shell estimate with the terminal font size setting (#905)', async () => {
    const spawn = await hydrateShellForPromptedAgent({ terminalFontSize: 20 })

    // The 520 x 360 frame is raised to the agent minimum, 520 x 520, at font 20:
    // (520 - 26) / (20 * 0.6) = 41.2 and (520 - 50) / (20 * 1.15) = 20.4.
    expect(spawn).toHaveBeenCalledWith(expect.objectContaining({ cols: 41, rows: 20 }))
  })
})
