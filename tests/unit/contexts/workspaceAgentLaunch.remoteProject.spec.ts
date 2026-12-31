import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  launchWorkspaceAgentSession,
  resolveWorkspaceAgentLaunchBinding,
} from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useWorkspaceAgentLaunch.shared'

describe('remote project agent launch', () => {
  afterEach(() => vi.unstubAllGlobals())

  function mockMounts(mounts: Array<{ mountId: string; rootPath: string; endpointId?: string }>) {
    const invoke = vi.fn().mockResolvedValue({
      mounts: mounts.map(mount => ({ endpointId: 'worker-1', ...mount })),
    })
    vi.stubGlobal('window', { opencoveApi: { controlSurface: { invoke } } })
    return invoke
  }

  const projectOptions = {
    workspaceId: 'project-remote',
    workspacePath: '/local/user-data/projects/project-remote',
    targetSpace: null,
  }

  it.each([
    '/local/user-data/projects/project-remote',
    'C:\\Users\\test\\projects\\project-remote\\',
  ])('resolves the default mount for a placeholder on either host platform: %s', async path => {
    mockMounts([{ mountId: 'remote-mount', rootPath: '/remote/project' }])
    await expect(
      resolveWorkspaceAgentLaunchBinding({ ...projectOptions, workspacePath: path }),
    ).resolves.toEqual({ mountId: 'remote-mount', executionDirectory: '/remote/project' })
  })

  it('preserves the mount of the Space over the project default', async () => {
    mockMounts([
      { mountId: 'default', rootPath: '/remote/default' },
      { mountId: 'selected', rootPath: '/remote/selected' },
    ])
    await expect(
      resolveWorkspaceAgentLaunchBinding({
        ...projectOptions,
        targetSpace: {
          id: 'space-1',
          name: 'space-1',
          directoryPath: '',
          targetMountId: 'selected',
          labelColor: null,
          nodeIds: [],
          rect: null,
        },
      }),
    ).resolves.toEqual({ mountId: 'selected', executionDirectory: '/remote/selected' })
  })

  it('goes on in the folder of the session before', async () => {
    mockMounts([{ mountId: 'remote-mount', rootPath: '/remote/project' }])
    await expect(
      resolveWorkspaceAgentLaunchBinding({
        ...projectOptions,
        previousRun: { directory: '/remote/project/subdir' },
      }),
    ).resolves.toEqual({ mountId: 'remote-mount', executionDirectory: '/remote/project/subdir' })
  })

  // It started on this computer before, where that folder is not the Worker's.
  it('refuses a folder that no location of the project holds', async () => {
    mockMounts([{ mountId: 'remote-mount', rootPath: '/remote/project' }])
    await expect(
      resolveWorkspaceAgentLaunchBinding({
        ...projectOptions,
        previousRun: { directory: '/external/worktree' },
      }),
    ).rejects.toMatchObject({
      code: 'common.invalid_input',
      details: { reason: 'directory_outside_worker_mount' },
    })
  })

  // The default location decides, also in a project with a local folder.
  it.each([
    {
      name: 'its default location',
      mounts: [
        { mountId: 'remote-mount', rootPath: '/remote/project' },
        { mountId: 'local-mount', rootPath: '/local/project', endpointId: 'local' },
      ],
      expected: { mountId: 'remote-mount', executionDirectory: '/remote/project' },
    },
    {
      name: 'its own folder without a location',
      mounts: [],
      expected: { mountId: null, executionDirectory: '/local/project' },
    },
  ])('starts a session of a project with a local folder in $name', async ({ mounts, expected }) => {
    mockMounts(mounts)
    await expect(
      resolveWorkspaceAgentLaunchBinding({ ...projectOptions, workspacePath: '/local/project' }),
    ).resolves.toEqual(expected)
  })

  it('rejects a missing default mount instead of launching from a local placeholder', async () => {
    mockMounts([])
    await expect(resolveWorkspaceAgentLaunchBinding(projectOptions)).rejects.toThrow(
      'Project has no mounts yet',
    )
  })

  it('propagates mount lookup failures', async () => {
    mockMounts([]).mockRejectedValue(new Error('Worker unavailable'))
    await expect(resolveWorkspaceAgentLaunchBinding(projectOptions)).rejects.toThrow(
      'Worker unavailable',
    )
  })

  it('never takes the own folder of a project when its locations could not be listed', async () => {
    mockMounts([]).mockRejectedValue(new Error('Worker unavailable'))
    await expect(
      resolveWorkspaceAgentLaunchBinding({ ...projectOptions, workspacePath: '/local/project' }),
    ).rejects.toThrow('Worker unavailable')
  })

  it('routes a project canvas launch to the remote mount instead of its local placeholder', async () => {
    const workspacePath = '/local/user-data/projects/project-remote'
    const invoke = vi.fn(async (request: { id: string }) => {
      if (request.id === 'mount.list') {
        return {
          mounts: [{ mountId: 'remote-mount', rootPath: '/remote/project' }],
        }
      }
      return {
        sessionId: 'remote-session',
        executionContext: {
          workingDirectory: '/remote/project',
          endpoint: { endpointId: 'remote-worker' },
          mountId: 'remote-mount',
        },
      }
    })
    const localLaunch = vi.fn(async () => ({ sessionId: 'local-session' }))
    vi.stubGlobal('window', {
      opencoveApi: { controlSurface: { invoke }, agent: { launch: localLaunch } },
    })

    const binding = await resolveWorkspaceAgentLaunchBinding({
      workspaceId: 'project-remote',
      workspacePath,
      targetSpace: null,
    })
    const launched = await launchWorkspaceAgentSession({
      ...binding,
      workspacePath,
      provider: 'codex',
      prompt: '',
      mode: 'new',
      model: null,
      mergedEnv: {},
      agentSettings: {
        agentFullAccess: true,
        codexReuseRunningAppServer: false,
        defaultTerminalProfileId: null,
      },
      launchGeometry: { terminalGeometry: { cols: 80, rows: 24 } },
    })

    expect(localLaunch).not.toHaveBeenCalled()
    expect(invoke).toHaveBeenCalledWith({
      kind: 'command',
      id: 'session.launchAgentInMount',
      clientFeatures: { managedClaudeResumeBindingV1: true },
      payload: expect.objectContaining({
        mountId: 'remote-mount',
        cwdUri: 'file:///remote/project',
      }),
    })
    expect(launched.executionDirectory).toBe('/remote/project')
    expect(launched.workerBinding.endpointId).toBe('remote-worker')
  })
})
