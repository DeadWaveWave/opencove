import { describe, expect, it, vi } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerSessionPrepareOrReviveHandler } from '../../../src/app/main/controlSurface/handlers/sessionPrepareOrReviveHandler'
import type { ControlSurfaceContext } from '../../../src/app/main/controlSurface/types'
import { createReadyTerminalAdmissionDeps } from '../contexts/controlSurfaceTestTerminalAvailability'

const ctx: ControlSurfaceContext = {
  now: () => new Date('2026-07-10T00:00:00.000Z'),
  capabilities: {
    webShell: false,
    sync: { state: true, events: true },
    sessionStreaming: {
      enabled: true,
      ptyProtocolVersion: 1,
      replayWindowMaxBytes: 400_000,
      roles: { viewer: true, controller: true },
      webAuth: { ticketToCookie: true, cookieSession: true },
    },
  },
}

function createRemoteRecoveryStore(
  terminalGeometry: { cols: number; rows: number } | null = { cols: 80, rows: 24 },
) {
  return {
    readAppState: async () => ({
      formatVersion: 1,
      activeWorkspaceId: 'workspace-1',
      settings: {},
      workspaces: [
        {
          id: 'workspace-1',
          name: 'Workspace',
          path: '/tmp/workspace',
          worktreesRoot: '',
          pullRequestBaseBranchOptions: [],
          environmentVariables: {},
          spaceArchiveRecords: [],
          viewport: { x: 0, y: 0, zoom: 1 },
          isMinimapVisible: true,
          activeSpaceId: null,
          spaces: [],
          nodes: [
            {
              id: 'terminal-1',
              sessionId: 'home-session-1',
              title: 'Shell',
              position: { x: 0, y: 0 },
              width: 520,
              height: 360,
              kind: 'terminal',
              profileId: null,
              runtimeKind: 'posix',
              terminalGeometry,
              status: null,
              startedAt: null,
              endedAt: null,
              exitCode: null,
              lastError: null,
              scrollback: 'durable history',
              executionDirectory: '/tmp/workspace',
              expectedDirectory: '/tmp/workspace',
              agent: null,
              task: null,
            },
          ],
        },
      ],
    }),
    readNodeScrollback: async () => 'worker checkpoint',
  } as never
}

describe('session.prepareOrRevive remote terminal recovery', () => {
  it('reattaches a persisted remote route before deciding to spawn a replacement shell', async () => {
    let active = false
    const restoreTerminalSession = vi.fn(async () => {
      active = true
      return true
    })
    const controlSurface = createControlSurface()
    registerSessionPrepareOrReviveHandler(controlSurface, {
      ...createReadyTerminalAdmissionDeps(),
      getPersistenceStore: async () => createRemoteRecoveryStore(),
      ptyStreamHub: {
        isSessionActive: vi.fn(() => active),
      } as never,
      ptyRuntime: { write: vi.fn() },
      restoreTerminalSession,
    })

    const result = await controlSurface.invoke(ctx, {
      kind: 'command',
      id: 'session.prepareOrRevive',
      payload: { workspaceId: 'workspace-1' },
    })

    expect(result.ok).toBe(true)
    if (!result.ok) {
      return
    }
    expect(restoreTerminalSession).toHaveBeenCalledWith({
      nodeId: 'terminal-1',
      sessionId: 'home-session-1',
      fallbackGeometry: { cols: 80, rows: 24 },
    })
    expect(result.value).toMatchObject({
      nodes: [
        {
          nodeId: 'terminal-1',
          sessionId: 'home-session-1',
          recoveryState: 'live',
          isLiveSessionReattach: true,
          scrollback: 'worker checkpoint',
        },
      ],
    })
  })

  it('hands the frame estimate to remote recovery when the node has no persisted size (#905)', async () => {
    let active = false
    const restoreTerminalSession = vi.fn(async () => {
      active = true
      return true
    })
    const controlSurface = createControlSurface()
    registerSessionPrepareOrReviveHandler(controlSurface, {
      ...createReadyTerminalAdmissionDeps(),
      getPersistenceStore: async () => createRemoteRecoveryStore(null),
      ptyStreamHub: { isSessionActive: vi.fn(() => active) } as never,
      ptyRuntime: { write: vi.fn() },
      restoreTerminalSession,
    })

    await controlSurface.invoke(ctx, {
      kind: 'command',
      id: 'session.prepareOrRevive',
      payload: { workspaceId: 'workspace-1' },
    })

    // The node is 520 x 360 and the default terminal font size is 13.
    expect(restoreTerminalSession).toHaveBeenCalledWith({
      nodeId: 'terminal-1',
      sessionId: 'home-session-1',
      fallbackGeometry: { cols: 63, rows: 20 },
    })
  })

  it('does not spawn a replacement when remote recovery rejects transiently', async () => {
    const restoreTerminalSession = vi.fn(async () => {
      throw new Error('temporary remote recovery failure')
    })
    const controlSurface = createControlSurface()
    registerSessionPrepareOrReviveHandler(controlSurface, {
      ...createReadyTerminalAdmissionDeps(),
      getPersistenceStore: async () => createRemoteRecoveryStore(),
      ptyStreamHub: {
        isSessionActive: vi.fn(() => false),
      } as never,
      ptyRuntime: { write: vi.fn() },
      restoreTerminalSession,
    })

    const result = await controlSurface.invoke(ctx, {
      kind: 'command',
      id: 'session.prepareOrRevive',
      payload: { workspaceId: 'workspace-1' },
    })

    expect(result.ok).toBe(false)
    expect(restoreTerminalSession).toHaveBeenCalledTimes(1)
    if (!result.ok) {
      expect(result.error.debugMessage).toContain('temporary remote recovery failure')
    }
  })
})
