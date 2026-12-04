import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import { describe, expect, it, vi } from 'vitest'
import {
  prepareTerminalNode,
  resolveNodeInitialPtyGeometry,
  resolvePrepareOrReviveResumeLocateTimeoutMs,
} from '../../../src/app/main/controlSurface/handlers/sessionPrepareOrRevivePreparation'
import { toPreparedNodeResult } from '../../../src/app/main/controlSurface/handlers/sessionPrepareOrReviveShared'
import type { ControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import type { ControlSurfaceContext } from '../../../src/app/main/controlSurface/types'
import type {
  NormalizedPersistedNode,
  NormalizedPersistedSpace,
  NormalizedPersistedWorkspace,
} from '../../../src/platform/persistence/sqlite/normalize'

const ctx: ControlSurfaceContext = {
  now: () => new Date('2026-05-01T00:00:00.000Z'),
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

function createNode(overrides: Partial<NormalizedPersistedNode>): NormalizedPersistedNode {
  return {
    id: 'node-1',
    sessionId: null,
    title: 'agent',
    position: { x: 0, y: 0 },
    width: 520,
    height: 720,
    kind: 'agent',
    profileId: null,
    runtimeKind: null,
    terminalGeometry: null,
    terminalProviderHint: null,
    labelColorOverride: null,
    sidebarSortOrder: null,
    status: 'running',
    startedAt: null,
    endedAt: null,
    exitCode: null,
    lastError: null,
    executionDirectory: '/tmp/workspace',
    expectedDirectory: '/tmp/workspace',
    agent: null,
    task: null,
    scrollback: null,
    ...overrides,
  }
}

function createWorkspace(
  overrides: Partial<NormalizedPersistedWorkspace> = {},
): NormalizedPersistedWorkspace {
  return {
    id: 'workspace-1',
    name: 'repo',
    iconId: null,
    path: '/tmp/workspace',
    worktreesRoot: '',
    pullRequestBaseBranchOptions: [],
    environmentVariables: {},
    spaceArchiveRecords: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    isMinimapVisible: true,
    spaces: [],
    activeSpaceId: null,
    nodes: [],
    ...overrides,
  }
}

describe('session prepare/revive terminal geometry', () => {
  it('uses durable terminal geometry when it still fits the node frame', () => {
    const geometry = resolveNodeInitialPtyGeometry(
      createNode({ terminalGeometry: { cols: 64, rows: 44 }, width: 900, height: 900 }),
      { terminalFontSize: 13 } as never,
    )

    expect(geometry).toEqual({ cols: 64, rows: 44 })
  })

  it('does not shrink durable terminal geometry during restore', () => {
    const geometry = resolveNodeInitialPtyGeometry(
      createNode({ terminalGeometry: { cols: 80, rows: 44 }, width: 520, height: 720 }),
      { terminalFontSize: 13 } as never,
    )

    expect(geometry).toEqual({ cols: 80, rows: 44 })
  })

  it('preserves restored OpenCode durable geometry without provider widening', () => {
    const geometry = resolveNodeInitialPtyGeometry(
      createNode({ terminalGeometry: { cols: 64, rows: 44 }, width: 520, height: 720 }),
      { terminalFontSize: 13 } as never,
      'opencode',
    )

    expect(geometry).toEqual({ cols: 64, rows: 44 })
  })

  it('falls back to a bounded frame estimate when no durable geometry exists', () => {
    const geometry = resolveNodeInitialPtyGeometry(
      createNode({ terminalGeometry: null, width: 520, height: 720 }),
      { terminalFontSize: 13 } as never,
    )

    expect(geometry).toEqual({ cols: 63, rows: 44 })
  })

  it('returns worker-prepared geometry instead of stale null persisted geometry', () => {
    const result = toPreparedNodeResult(createNode({ terminalGeometry: null }), {
      recoveryState: 'revived',
      sessionId: 'revived-session',
      isLiveSessionReattach: false,
      profileId: null,
      runtimeKind: 'posix',
      status: 'standby',
      startedAt: '2026-04-30T00:00:00.000Z',
      endedAt: null,
      exitCode: null,
      lastError: null,
      scrollback: null,
      terminalGeometry: { cols: 72, rows: 42 },
      executionDirectory: '/tmp/workspace',
      expectedDirectory: '/tmp/workspace',
      agent: null,
    })

    expect(result.terminalGeometry).toEqual({ cols: 72, rows: 42 })
  })

  it('spawns a restarted terminal at the frame estimate and reports that size when nothing was persisted', async () => {
    const invoke = vi.fn(async (_ctx, request) => {
      expect(request.id).toBe('pty.spawn')
      return {
        ok: true,
        value: {
          sessionId: 'restarted-terminal-session',
          profileId: null,
          runtimeKind: 'posix' as const,
        },
      }
    })

    const prepared = await prepareTerminalNode({
      settings: DEFAULT_AGENT_SETTINGS,
      controlSurface: { invoke } as unknown as ControlSurface,
      ctx,
      ptyRuntime: { write: vi.fn() } as never,
      store: {
        readNodeScrollback: vi.fn(async () => null),
      } as never,
      workspace: createWorkspace(),
      node: createNode({
        kind: 'terminal',
        title: 'terminal',
        profileId: null,
        runtimeKind: 'posix',
        terminalGeometry: null,
        width: 520,
        height: 720,
      }),
      space: null,
    })

    expect(invoke.mock.calls[0]?.[1].payload).toMatchObject({
      cwd: '/tmp/workspace',
      cols: 63,
      rows: 44,
    })
    expect(prepared.sessionId).toBe('restarted-terminal-session')
    expect(prepared.terminalGeometry).toEqual({ cols: 63, rows: 44 })
  })

  it('scales the restart estimate with the terminal font size and the node frame', async () => {
    const invoke = vi.fn(async () => ({
      ok: true,
      value: { sessionId: 'sized-session', profileId: null, runtimeKind: 'posix' as const },
    }))

    const prepared = await prepareTerminalNode({
      settings: { ...DEFAULT_AGENT_SETTINGS, terminalFontSize: 20 },
      controlSurface: { invoke } as unknown as ControlSurface,
      ctx,
      ptyRuntime: { write: vi.fn() } as never,
      store: { readNodeScrollback: vi.fn(async () => null) } as never,
      workspace: createWorkspace(),
      node: createNode({ kind: 'terminal', terminalGeometry: null, width: 900, height: 500 }),
      space: null,
    })

    // (900 - 26) / (20 * 0.6) = 72.8 and (500 - 50) / (20 * 1.15) = 19.5
    expect(invoke.mock.calls[0]?.[1].payload).toMatchObject({ cols: 72, rows: 19 })
    expect(prepared.terminalGeometry).toEqual({ cols: 72, rows: 19 })
  })

  it('spawns a restarted terminal at its persisted size and reports it', async () => {
    const invoke = vi.fn(async () => ({
      ok: true,
      value: { sessionId: 'persisted-session', profileId: null, runtimeKind: 'posix' as const },
    }))

    const prepared = await prepareTerminalNode({
      settings: DEFAULT_AGENT_SETTINGS,
      controlSurface: { invoke } as unknown as ControlSurface,
      ctx,
      ptyRuntime: { write: vi.fn() } as never,
      store: { readNodeScrollback: vi.fn(async () => null) } as never,
      workspace: createWorkspace(),
      node: createNode({
        kind: 'terminal',
        terminalGeometry: { cols: 101, rows: 33 },
        width: 520,
        height: 720,
      }),
      space: null,
    })

    expect(invoke.mock.calls[0]?.[1].payload).toMatchObject({ cols: 101, rows: 33 })
    expect(prepared.terminalGeometry).toEqual({ cols: 101, rows: 33 })
  })

  it('resumes a verified terminal agent binding exactly once in the fresh PTY', async () => {
    const write = vi.fn()
    const waitForShellReady = vi.fn(async () => undefined)
    const controlSurface: ControlSurface = {
      invoke: vi.fn(async (_ctx, request) => {
        expect(request.id).toBe('pty.spawn')
        return {
          ok: true,
          value: {
            sessionId: 'restarted-terminal-agent-session',
            profileId: null,
            runtimeKind: 'posix' as const,
          },
        }
      }),
    } as ControlSurface

    const prepared = await prepareTerminalNode({
      settings: DEFAULT_AGENT_SETTINGS,
      controlSurface,
      ctx,
      store: {
        readNodeScrollback: vi.fn(async () => null),
      } as never,
      ptyRuntime: { write, waitForShellReady } as never,
      workspace: createWorkspace(),
      node: createNode({
        kind: 'terminal',
        title: 'codex',
        agent: {
          provider: 'codex',
          resumeSessionId: 'resume-terminal-1',
          resumeSessionIdVerified: true,
        },
      }),
      space: null,
    })

    expect(prepared.sessionId).toBe('restarted-terminal-agent-session')
    expect(waitForShellReady).toHaveBeenCalledWith('restarted-terminal-agent-session')
    expect(write).toHaveBeenNthCalledWith(
      1,
      'restarted-terminal-agent-session',
      'codex resume resume-terminal-1\r',
    )
    expect(write).toHaveBeenCalledTimes(1)
  })

  it('does not relaunch an unverified terminal agent hint', async () => {
    const write = vi.fn()
    const controlSurface: ControlSurface = {
      invoke: vi.fn(async () => ({
        ok: true,
        value: {
          sessionId: 'restarted-hinted-terminal',
          profileId: null,
          runtimeKind: 'posix' as const,
        },
      })),
    } as ControlSurface

    const prepared = await prepareTerminalNode({
      settings: DEFAULT_AGENT_SETTINGS,
      controlSurface,
      ctx,
      store: {
        readNodeScrollback: vi.fn(async () => null),
      } as never,
      ptyRuntime: { write } as never,
      workspace: createWorkspace(),
      node: createNode({
        kind: 'terminal',
        title: 'codex',
        terminalProviderHint: 'codex',
        agent: {
          provider: 'codex',
          resumeSessionId: null,
          resumeSessionIdVerified: false,
        },
      }),
      space: null,
    })

    expect(prepared.sessionId).toBe('restarted-hinted-terminal')
    expect(write).not.toHaveBeenCalled()
  })

  it('restarts a mounted terminal through the current mount when the persisted Space mount is stale', async () => {
    const worktreePath = '/tmp/workspace/worktrees/feature-a'
    const currentMount = {
      mountId: 'mount-current',
      projectId: 'workspace-1',
      name: 'Current',
      sortOrder: 0,
      endpointId: 'local',
      targetId: 'target-current',
      rootPath: '/tmp/workspace',
      rootUri: 'file:///tmp/workspace',
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-01T00:00:00.000Z',
    }
    const space: NormalizedPersistedSpace = {
      id: 'space-1',
      name: 'Feature',
      directoryPath: worktreePath,
      targetMountId: 'mount-stale',
      parentSpaceId: null,
      boundary: {
        allowedMountIds: null,
        scopesByMountId: null,
        allowedPluginIds: null,
        capabilities: null,
        trustLevel: null,
      },
      sortOrder: 0,
      labelColor: null,
      nodeIds: ['node-1'],
      rect: null,
    }
    const controlSurface: ControlSurface = {
      invoke: vi.fn(async (_ctx, request) => {
        if (request.id === 'mount.list') {
          return {
            ok: true,
            value: { projectId: 'workspace-1', mounts: [currentMount] },
          }
        }

        expect(request.id).toBe('pty.spawnInMount')
        expect(request.payload).toMatchObject({
          mountId: 'mount-current',
          cwdUri: 'file:///tmp/workspace/worktrees/feature-a',
          cols: 63,
          rows: 44,
        })
        return {
          ok: true,
          value: {
            sessionId: 'mounted-terminal-session',
            profileId: null,
            runtimeKind: 'posix' as const,
          },
        }
      }),
    } as ControlSurface

    const prepared = await prepareTerminalNode({
      settings: DEFAULT_AGENT_SETTINGS,
      controlSurface,
      ctx,
      ptyRuntime: { write: vi.fn() } as never,
      store: {
        readNodeScrollback: vi.fn(async () => null),
      } as never,
      workspace: createWorkspace({ spaces: [space], activeSpaceId: space.id }),
      node: createNode({
        kind: 'terminal',
        title: 'terminal',
        runtimeKind: 'posix',
        executionDirectory: worktreePath,
        expectedDirectory: worktreePath,
      }),
      space,
    })

    expect(prepared.sessionId).toBe('mounted-terminal-session')
    expect(prepared.executionDirectory).toBe(worktreePath)
    expect(prepared.expectedDirectory).toBe(worktreePath)
  })
})

describe('session prepare/revive resume discovery timeout', () => {
  it('uses a short polling window only for very recent agent launches', () => {
    const nowMs = Date.parse('2026-04-29T12:00:00.000Z')

    expect(resolvePrepareOrReviveResumeLocateTimeoutMs(nowMs - 5_000, nowMs)).toBeGreaterThan(0)
    expect(resolvePrepareOrReviveResumeLocateTimeoutMs(nowMs - 5 * 60_000, nowMs)).toBe(0)
    expect(resolvePrepareOrReviveResumeLocateTimeoutMs(Number.NaN, nowMs)).toBe(0)
  })
})
