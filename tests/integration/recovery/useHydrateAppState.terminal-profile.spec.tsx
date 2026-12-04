import React, { useState } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import { installMockStorage } from '../../support/persistenceTestStorage'

type HydrationOverrides = {
  terminalGeometry?: { cols: number; rows: number }
  terminalFontSize?: number
}

async function hydrateTerminalLocally(overrides: HydrationOverrides) {
  {
    const storage = installMockStorage()

    storage.setItem(
      'opencove:m0:workspace-state',
      JSON.stringify({
        activeWorkspaceId: 'workspace-1',
        workspaces: [
          {
            id: 'workspace-1',
            name: 'Workspace 1',
            path: 'C:\\repo',
            viewport: { x: 0, y: 0, zoom: 1 },
            isMinimapVisible: true,
            spaces: [],
            activeSpaceId: null,
            nodes: [
              {
                id: 'terminal-node-1',
                title: 'terminal-1',
                position: { x: 0, y: 0 },
                width: 520,
                height: 360,
                kind: 'terminal',
                profileId: 'wsl:ubuntu',
                runtimeKind: 'wsl',
                ...(overrides.terminalGeometry
                  ? { terminalGeometry: overrides.terminalGeometry }
                  : {}),
                status: null,
                startedAt: null,
                endedAt: null,
                exitCode: null,
                lastError: null,
                scrollback: null,
                executionDirectory: 'C:\\repo',
                expectedDirectory: 'C:\\repo',
                agent: null,
                task: null,
              },
            ],
          },
        ],
        settings: {
          defaultTerminalProfileId: 'powershell',
        },
      }),
    )

    const spawn = vi.fn(async () => ({
      sessionId: 'terminal-session-1',
      profileId: 'wsl:Ubuntu',
      runtimeKind: 'wsl' as const,
    }))

    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      writable: true,
      value: {
        pty: { spawn },
        agent: {
          launch: vi.fn(),
          resolveResumeSessionId: vi.fn(async () => ({ resumeSessionId: null })),
        },
      },
    })

    vi.resetModules()

    const { useAppStore } = await import('../../../src/app/renderer/shell/store/useAppStore')
    useAppStore.setState({
      workspaces: [],
      activeWorkspaceId: null,
      projectContextMenu: null,
      projectDeleteConfirmation: null,
      isRemovingProject: false,
      agentSettings: {
        ...DEFAULT_AGENT_SETTINGS,
        ...(overrides.terminalFontSize ? { terminalFontSize: overrides.terminalFontSize } : {}),
      },
      isSettingsOpen: false,
      focusRequest: null,
      persistNotice: null,
    })

    const { useHydrateAppState } =
      await import('../../../src/app/renderer/shell/hooks/useHydrateAppState')

    function Harness() {
      const [_agentSettings, setAgentSettings] = useState(DEFAULT_AGENT_SETTINGS)
      const workspaces = useAppStore(state => state.workspaces)
      const activeWorkspaceId = useAppStore(state => state.activeWorkspaceId)

      const { isHydrated } = useHydrateAppState({
        activeWorkspaceId,
        setAgentSettings,
      })

      const workspace = workspaces.find(item => item.id === 'workspace-1') ?? null
      const terminalNode = workspace?.nodes.find(node => node.id === 'terminal-node-1') ?? null

      return (
        <div>
          <div data-testid="hydrated">{String(isHydrated)}</div>
          <div data-testid="terminal-session-id">{terminalNode?.data.sessionId ?? 'none'}</div>
          <div data-testid="terminal-profile-id">
            {String(terminalNode?.data.profileId ?? 'none')}
          </div>
          <div data-testid="terminal-runtime-kind">
            {String(terminalNode?.data.runtimeKind ?? 'none')}
          </div>
        </div>
      )
    }

    render(<Harness />)

    await waitFor(() => {
      expect(screen.getByTestId('hydrated')).toHaveTextContent('true')
    })

    return { spawn }
  }
}

describe('useHydrateAppState terminal profile recovery', () => {
  it('rehydrates a terminal using the persisted node profile instead of the current settings default', async () => {
    const { spawn } = await hydrateTerminalLocally({})

    expect(spawn).toHaveBeenCalledWith({
      canvasNodeId: 'terminal-node-1',
      cwd: 'C:\\repo',
      profileId: 'wsl:ubuntu',
      cols: 63,
      rows: 20,
    })
    expect(screen.getByTestId('terminal-session-id')).toHaveTextContent('terminal-session-1')
    expect(screen.getByTestId('terminal-profile-id')).toHaveTextContent('wsl:Ubuntu')
    expect(screen.getByTestId('terminal-runtime-kind')).toHaveTextContent('wsl')
  })
})

describe('useHydrateAppState local terminal spawn size (#905)', () => {
  it('spawns at the persisted terminal geometry instead of the frame estimate', async () => {
    const { spawn } = await hydrateTerminalLocally({ terminalGeometry: { cols: 101, rows: 33 } })

    expect(spawn).toHaveBeenCalledWith(expect.objectContaining({ cols: 101, rows: 33 }))
  })

  it('scales the frame estimate with the terminal font size setting', async () => {
    const { spawn } = await hydrateTerminalLocally({ terminalFontSize: 20 })

    // A 520 x 360 node at font 20: (520 - 26) / (20 * 0.6) = 41.2 and (360 - 50) / (20 * 1.15) = 13.5.
    expect(spawn).toHaveBeenCalledWith(expect.objectContaining({ cols: 41, rows: 13 }))
  })
})
