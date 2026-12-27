import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import type { ControlSurfaceContext } from '../../../src/app/main/controlSurface/types'
import { createAppError } from '../../../src/shared/errors/appError'
import { registerSessionHandlers } from '../../../src/app/main/controlSurface/handlers/sessionHandlers'
import type { PtyStreamHub } from '../../../src/app/main/controlSurface/ptyStream/ptyStreamHub'
import {
  createReadyTerminalAdmissionDeps,
  createTestAgentProviderRegistry,
} from './controlSurfaceTestTerminalAvailability'

// This suite checks provider contribution dispatch. Platform shell wrapping has its own
// resolver tests; using the host resolver here makes the command assertions Windows-dependent.
vi.mock('../../../src/contexts/agent/infrastructure/cli/AgentLaunchSpawnResolver', () => ({
  resolveAgentLaunchSpawn: async (input: {
    cwd: string
    command: string
    args: string[]
    profileId?: string | null
    env?: NodeJS.ProcessEnv
  }) => ({
    ...input,
    profileId: input.profileId ?? null,
    env: input.env ?? {},
    runtimeKind: 'posix',
  }),
}))

const ctx: ControlSurfaceContext = {
  now: () => new Date('2026-03-27T00:00:00.000Z'),
  capabilities: {
    webShell: false,
    sync: {
      state: true,
      events: true,
    },
    sessionStreaming: {
      enabled: true,
      ptyProtocolVersion: 1,
      replayWindowMaxBytes: 400_000,
      roles: {
        viewer: true,
        controller: true,
      },
      webAuth: {
        ticketToCookie: true,
        cookieSession: true,
      },
    },
  },
}
const originalUseRealAgents = process.env.OPENCOVE_TEST_USE_REAL_AGENTS

afterEach(() => {
  if (originalUseRealAgents === undefined) {
    delete process.env.OPENCOVE_TEST_USE_REAL_AGENTS
  } else {
    process.env.OPENCOVE_TEST_USE_REAL_AGENTS = originalUseRealAgents
  }
})

function createStubStore(state: unknown) {
  return {
    readWorkspaceStateRaw: async () => null,
    writeWorkspaceStateRaw: async () => ({ ok: true, level: 'full', bytes: 0 }),
    readAppState: async () => state,
    writeAppState: async () => ({ ok: true, level: 'full', bytes: 1 }),
    readNodeScrollback: async () => null,
    writeNodeScrollback: async () => ({ ok: true, level: 'full', bytes: 0 }),
    consumeRecovery: () => null,
    dispose: () => undefined,
  }
}

function createTopologyStub() {
  return {
    listMounts: async () => ({ projectId: 'ws1', mounts: [] }),
  } as never
}

describe('control surface session launch agent', () => {
  it('allows launching agent sessions with an empty prompt', async () => {
    const appState = {
      formatVersion: 1,
      activeWorkspaceId: 'ws1',
      workspaces: [
        {
          id: 'ws1',
          name: 'Workspace',
          path: '/repo',
          worktreesRoot: '',
          viewport: { x: 0, y: 0, zoom: 1 },
          isMinimapVisible: true,
          spaces: [
            {
              id: 's1',
              name: 'Space A',
              directoryPath: '/repo',
              labelColor: null,
              nodeIds: [],
              rect: null,
            },
          ],
          activeSpaceId: null,
          nodes: [],
          spaceArchiveRecords: [],
        },
      ],
      settings: {},
    }

    const controlSurface = createControlSurface()
    const ptyStreamHub: Pick<PtyStreamHub, 'registerSessionMetadata' | 'hasSession'> = {
      registerSessionMetadata: () => undefined,
      hasSession: () => false,
    }

    registerSessionHandlers(controlSurface, {
      ...createReadyTerminalAdmissionDeps(),
      agentProviderRegistry: createTestAgentProviderRegistry(),
      userDataPath: '/tmp/opencove-test-user-data',
      approvedWorkspaces: {
        registerRoot: async () => undefined,
        isPathApproved: async () => true,
      },
      getPersistenceStore: async () => createStubStore(appState),
      ptyRuntime: {
        spawnSession: async () => ({ sessionId: 'pty-empty-prompt' }),
        write: () => undefined,
        resize: () => undefined,
        kill: () => undefined,
        onData: () => () => undefined,
        onExit: () => () => undefined,
        attach: () => undefined,
        detach: () => undefined,
        snapshot: () => '',
        startSessionStateWatcher: () => undefined,
        dispose: () => undefined,
      },
      ptyStreamHub: ptyStreamHub as unknown as PtyStreamHub,
      topology: createTopologyStub(),
    })

    const launched = await controlSurface.invoke(ctx, {
      kind: 'command',
      id: 'session.launchAgent',
      payload: { spaceId: 's1', prompt: '' },
    })

    expect(launched.ok).toBe(true)
    if (!launched.ok) {
      return
    }

    expect(launched.value.sessionId).toBe('pty-empty-prompt')

    const fetched = await controlSurface.invoke(ctx, {
      kind: 'query',
      id: 'session.get',
      payload: { sessionId: launched.value.sessionId },
    })

    expect(fetched.ok).toBe(true)
    if (fetched.ok) {
      expect(fetched.value.prompt).toBe('')
    }
  })

  it('launches an agent session by cwd when no spaces exist', async () => {
    const appState = {
      formatVersion: 1,
      activeWorkspaceId: 'ws1',
      workspaces: [
        {
          id: 'ws1',
          name: 'Workspace',
          path: '/repo',
          worktreesRoot: '',
          viewport: { x: 0, y: 0, zoom: 1 },
          isMinimapVisible: true,
          spaces: [],
          activeSpaceId: null,
          nodes: [],
          spaceArchiveRecords: [],
        },
      ],
      settings: {},
    }

    const controlSurface = createControlSurface()
    const ptyStreamHub: Pick<PtyStreamHub, 'registerSessionMetadata' | 'hasSession'> = {
      registerSessionMetadata: () => undefined,
      hasSession: () => false,
    }

    registerSessionHandlers(controlSurface, {
      ...createReadyTerminalAdmissionDeps(),
      agentProviderRegistry: createTestAgentProviderRegistry(),
      userDataPath: '/tmp/opencove-test-user-data',
      approvedWorkspaces: {
        registerRoot: async () => undefined,
        isPathApproved: async () => true,
      },
      getPersistenceStore: async () => createStubStore(appState),
      ptyRuntime: {
        spawnSession: async () => ({ sessionId: 'pty-cwd' }),
        write: () => undefined,
        resize: () => undefined,
        kill: () => undefined,
        onData: () => () => undefined,
        onExit: () => () => undefined,
        attach: () => undefined,
        detach: () => undefined,
        snapshot: () => '',
        startSessionStateWatcher: () => undefined,
        dispose: () => undefined,
      },
      ptyStreamHub: ptyStreamHub as unknown as PtyStreamHub,
      topology: createTopologyStub(),
    })

    const launched = await controlSurface.invoke(ctx, {
      kind: 'command',
      id: 'session.launchAgent',
      payload: { cwd: '/repo', prompt: 'hello' },
    })

    expect(launched.ok).toBe(true)
    if (!launched.ok) {
      return
    }

    expect(launched.value.sessionId).toBe('pty-cwd')

    const fetched = await controlSurface.invoke(ctx, {
      kind: 'query',
      id: 'session.get',
      payload: { sessionId: launched.value.sessionId },
    })

    expect(fetched.ok).toBe(true)
    if (fetched.ok) {
      expect(fetched.value.cwd).toBe('/repo')
    }
  })

  it('refuses a launch whose program cannot start, before any PTY is spawned', async () => {
    // A test run swaps real agents for a stub; this check is about the real program.
    vi.stubEnv('OPENCOVE_TEST_USE_REAL_AGENTS', '1')
    onTestFinished(() => {
      vi.unstubAllEnvs()
    })
    const appState = {
      formatVersion: 1,
      activeWorkspaceId: 'ws1',
      workspaces: [
        {
          id: 'ws1',
          name: 'Workspace',
          path: '/repo',
          worktreesRoot: '',
          viewport: { x: 0, y: 0, zoom: 1 },
          isMinimapVisible: true,
          spaces: [],
          activeSpaceId: null,
          nodes: [],
          spaceArchiveRecords: [],
        },
      ],
      settings: {},
    }
    const controlSurface = createControlSurface()
    const spawnSession = vi.fn(async () => ({ sessionId: 'never' }))
    const assertAgentExecutable = vi.fn(async (input: { provider: string; command: string }) => {
      throw createAppError('agent.launch_failed', {
        debugMessage: `${input.provider} is not installed`,
        details: { reason: 'executable_not_found' },
      })
    })
    registerSessionHandlers(controlSurface, {
      ...createReadyTerminalAdmissionDeps(),
      agentProviderRegistry: createTestAgentProviderRegistry(),
      userDataPath: '/tmp/opencove-test-user-data',
      approvedWorkspaces: {
        registerRoot: async () => undefined,
        isPathApproved: async () => true,
      },
      getPersistenceStore: async () => createStubStore(appState),
      ptyRuntime: {
        spawnSession,
        write: () => undefined,
        resize: () => undefined,
        kill: () => undefined,
        onData: () => () => undefined,
        onExit: () => () => undefined,
        attach: () => undefined,
        detach: () => undefined,
        snapshot: () => '',
        startSessionStateWatcher: () => undefined,
        dispose: () => undefined,
      },
      ptyStreamHub: {
        registerSessionMetadata: () => undefined,
        hasSession: () => false,
      } as unknown as PtyStreamHub,
      topology: createTopologyStub(),
      assertAgentExecutable,
    })

    const launched = await controlSurface.invoke(ctx, {
      kind: 'command',
      id: 'session.launchAgent',
      payload: { cwd: '/repo', prompt: 'hello', provider: 'codex' },
    })

    expect(launched).toMatchObject({
      ok: false,
      error: { code: 'agent.launch_failed', details: { reason: 'executable_not_found' } },
    })
    expect(assertAgentExecutable).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'codex', command: 'codex' }),
    )
    expect(spawnSession).not.toHaveBeenCalled()
  })

  it('routes space-based agent launches through session.launchAgentInMount when the space resolves to a mount', async () => {
    const rootPath = path.join(process.cwd(), '.tmp-mounted-repo')
    const worktreePath = path.join(rootPath, 'worktrees', 'feature-a')
    const rootUri = pathToFileURL(rootPath).href
    const appState = {
      formatVersion: 1,
      activeWorkspaceId: 'ws1',
      workspaces: [
        {
          id: 'ws1',
          name: 'Workspace',
          path: rootPath,
          worktreesRoot: '',
          viewport: { x: 0, y: 0, zoom: 1 },
          isMinimapVisible: true,
          spaces: [
            {
              id: 's-mounted',
              name: 'Mounted Space',
              directoryPath: worktreePath,
              targetMountId: 'mount-1',
              labelColor: null,
              nodeIds: [],
              rect: null,
            },
          ],
          activeSpaceId: null,
          nodes: [],
          spaceArchiveRecords: [],
        },
      ],
      settings: {},
    }

    const spawnSession = vi.fn(async input => {
      expect(input.cwd).toBe(worktreePath)
      return { sessionId: 'pty-mounted' }
    })
    const controlSurface = createControlSurface()
    registerSessionHandlers(controlSurface, {
      ...createReadyTerminalAdmissionDeps(),
      agentProviderRegistry: createTestAgentProviderRegistry(),
      userDataPath: '/tmp/opencove-test-user-data',
      approvedWorkspaces: {
        registerRoot: async () => undefined,
        isPathApproved: async () => true,
      },
      getPersistenceStore: async () => createStubStore(appState),
      ptyRuntime: {
        spawnSession,
        write: () => undefined,
        resize: () => undefined,
        kill: () => undefined,
        onData: () => () => undefined,
        onExit: () => () => undefined,
        attach: () => undefined,
        detach: () => undefined,
        snapshot: () => '',
        startSessionStateWatcher: () => undefined,
        registerRemoteSession: () => 'remote-home-session',
        dispose: () => undefined,
      },
      ptyStreamHub: {
        registerSessionMetadata: () => undefined,
        hasSession: () => false,
      } as unknown as PtyStreamHub,
      topology: {
        listMounts: async () => ({
          projectId: 'ws1',
          mounts: [
            {
              mountId: 'mount-1',
              projectId: 'ws1',
              name: 'Primary',
              sortOrder: 0,
              endpointId: 'local',
              targetId: 'target-1',
              rootPath,
              rootUri,
              createdAt: '2026-03-27T00:00:00.000Z',
              updatedAt: '2026-03-27T00:00:00.000Z',
            },
          ],
        }),
        resolveMountTarget: async () => ({
          mountId: 'mount-1',
          endpointId: 'local',
          targetId: 'target-1',
          rootPath,
          rootUri,
        }),
      } as never,
    })

    const launched = await controlSurface.invoke(ctx, {
      kind: 'command',
      id: 'session.launchAgent',
      payload: { spaceId: 's-mounted', prompt: 'hello from mount' },
    })

    expect(launched.ok).toBe(true)
    if (!launched.ok) {
      return
    }

    expect(spawnSession).toHaveBeenCalledTimes(1)
    expect(launched.value.executionContext).toMatchObject({
      projectId: 'ws1',
      spaceId: 's-mounted',
      mountId: 'mount-1',
      targetId: 'target-1',
      workingDirectory: worktreePath,
      target: {
        rootPath,
        rootUri,
      },
      scope: {
        rootPath,
        rootUri,
      },
      endpoint: {
        endpointId: 'local',
        kind: 'local',
      },
    })

    const fetched = await controlSurface.invoke(ctx, {
      kind: 'query',
      id: 'session.get',
      payload: { sessionId: launched.value.sessionId },
    })

    expect(fetched.ok).toBe(true)
    if (fetched.ok) {
      expect(fetched.value.executionContext.projectId).toBe('ws1')
      expect(fetched.value.executionContext.spaceId).toBe('s-mounted')
      expect(fetched.value.executionContext.mountId).toBe('mount-1')
    }
  })

  it.each([
    ['pi', ['--session', 'provider-session'], false, undefined],
    ['kimi', ['--auto', '--session', 'provider-session'], false, undefined],
    [
      'codex',
      ['--dangerously-bypass-approvals-and-sandbox', 'resume', 'provider-session'],
      undefined,
      undefined,
    ],
    [
      'codex',
      ['--dangerously-bypass-approvals-and-sandbox', 'resume', 'provider-session'],
      true,
      undefined,
    ],
    [
      'codex',
      ['--dangerously-bypass-approvals-and-sandbox', 'resume', 'provider-session'],
      true,
      false,
    ],
    [
      'codex',
      ['--dangerously-bypass-approvals-and-sandbox', 'resume', 'provider-session'],
      false,
      true,
    ],
  ] as const)(
    'resumes %s through its registered contribution',
    async (provider, expectedArgs, savedReuse, overrideReuse) => {
      process.env.OPENCOVE_TEST_USE_REAL_AGENTS = '1'
      const spawnSession = vi.fn(async () => ({ sessionId: `pty-${provider}` }))
      const controlSurface = createControlSurface()
      const registry = createTestAgentProviderRegistry()
      const planner = vi.spyOn(registry.require(provider).launcher, 'createLaunchPlan')
      registerSessionHandlers(controlSurface, {
        ...createReadyTerminalAdmissionDeps(),
        agentProviderRegistry: registry,
        userDataPath: '/tmp/opencove-test-user-data',
        approvedWorkspaces: {
          registerRoot: async () => undefined,
          isPathApproved: async () => true,
        },
        // Saved full access, so the expected args include each provider's approval bypass.
        getPersistenceStore: async () =>
          createStubStore({
            settings: { agentFullAccess: true, codexReuseRunningAppServer: savedReuse },
          }),
        ptyRuntime: {
          spawnSession,
          write: () => undefined,
          resize: () => undefined,
          kill: () => undefined,
          onData: () => () => undefined,
          onExit: () => () => undefined,
          attach: () => undefined,
          detach: () => undefined,
          snapshot: () => '',
          startSessionStateWatcher: () => undefined,
          dispose: () => undefined,
        },
        ptyStreamHub: {
          registerSessionMetadata: () => undefined,
          hasSession: () => false,
        } as unknown as PtyStreamHub,
        topology: createTopologyStub(),
      })

      const launched = await controlSurface.invoke(ctx, {
        kind: 'command',
        id: 'session.launchAgent',
        payload: {
          cwd: '/repo',
          prompt: '',
          provider,
          mode: 'resume',
          resumeSessionId: 'provider-session',
          codexReuseRunningAppServer: overrideReuse,
        },
      })

      expect(launched.ok).toBe(true)
      expect(planner).toHaveBeenCalledWith(
        expect.objectContaining({
          codexReuseRunningAppServer: overrideReuse ?? savedReuse ?? false,
          mode: 'resume',
        }),
      )
      expect(spawnSession).toHaveBeenCalledWith(
        expect.objectContaining({
          command: provider,
          args: expectedArgs,
          agentProvider: provider,
          initialAgentState: 'standby',
        }),
      )
    },
  )
})
