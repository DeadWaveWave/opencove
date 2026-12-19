import { describe, expect, it, vi } from 'vitest'
import { TerminalAgentActivityEnvironmentService } from '../../../src/contexts/agent/infrastructure/terminal-activity/TerminalAgentActivityEnvironmentService'
import { terminalAgentAssetPaths } from '../../../src/contexts/agent/infrastructure/terminal-activity/TerminalAgentTelemetryAssetManifest'
import { observeTerminalAgentActivity } from '../../../src/app/main/controlSurface/sessionAgentHosting'
import { readGrantControl } from '../../../src/app/main/controlSurface/http/sessionGrantControlLevel'

/**
 * "No agent runs in this terminal" is positive knowledge only where the Worker installed activity
 * observation: an interactive bash or zsh with the PATH shim and the rc wrappers that keep it first.
 */
function service(platform: NodeJS.Platform = 'linux', live: readonly string[] = []) {
  const ensure = vi.fn(async () => terminalAgentAssetPaths('/private/instance'))
  const activity = new TerminalAgentActivityEnvironmentService({
    assets: { ensure },
    gateway: {
      reserveTerminal: async () => ({
        endpoint: 'http://127.0.0.1:1',
        token: 'fixture-only',
        commit: () => undefined,
        dispose: async () => undefined,
      }),
      hasLiveInvocation: sessionId => live.includes(sessionId),
    },
    inheritedPath: '/bin',
    inheritedShell: '/bin/bash',
    platform,
  })
  return { activity, ensure }
}

const shell = (command: string, extra: Record<string, unknown> = {}) => ({
  command,
  args: [],
  cwd: '/workspace',
  interactiveShell: true,
  environment: { PATH: '/bin' },
  ...extra,
})

const hub = (entries: string[] = [], phase: 'active' | 'exited' = 'active') => ({
  observeAgentState: () => null,
  listTerminalAgentActivityMetadata: () => ({
    entries: entries.map(sessionId => ({ sessionId, terminalAgentActivity: { phase } })),
  }),
})

async function spawned(
  activity: TerminalAgentActivityEnvironmentService,
  command: ReturnType<typeof shell>,
) {
  const prepared = await activity.prepare(command)
  prepared.commit('session-1')
  return prepared
}

const grant = {
  grantId: 'grant-1',
  tier: 'interact' as const,
  createdAt: '',
  projectId: 'project-1',
  spaceId: null,
  nodeId: 'node-123',
  sessionId: 'session-1',
}

async function personShell(readAgentActivity: (sessionId: string) => boolean | undefined) {
  const control = await readGrantControl(grant, {
    readAppState: async () => ({
      formatVersion: 1,
      activeWorkspaceId: 'project-1',
      workspaces: [
        {
          id: 'project-1',
          name: 'Review',
          path: '/tmp/review',
          nodes: [{ id: 'node-123', kind: 'terminal', title: 'Shell', sessionId: 'session-1' }],
          spaces: [],
        },
      ],
      settings: { agentControlLevel: 'collaborator' },
    }),
    readAgentState: () => null,
    readAgentActivity,
    readLineageRoot: async () => true,
  })
  return control.personShell === true
}

describe('activity observation per session', () => {
  it.each(['/bin/bash', '/usr/bin/zsh'])(
    'an interactive %s with no activity entry hosts no agent: the person’s shell',
    async command => {
      const { activity } = service()
      await spawned(activity, shell(command))
      expect(activity.observedShell('session-1')).toBe(command.endsWith('bash') ? 'bash' : 'zsh')
      expect(observeTerminalAgentActivity(hub(), activity, 'session-1')).toBe(false)
      expect(await personShell(id => observeTerminalAgentActivity(hub(), activity, id))).toBe(true)
    },
  )

  it('an activity entry is an agent, observed or not', async () => {
    const { activity } = service()
    expect(observeTerminalAgentActivity(hub(['session-1']), activity, 'session-1')).toBe(true)
    expect(observeTerminalAgentActivity(hub(['session-1']), undefined, 'session-1')).toBe(true)
  })

  it('an entry whose agent exited is no agent: the shell is the person’s again', async () => {
    const { activity } = service()
    await spawned(activity, shell('/bin/bash'))
    const exited = hub(['session-1'], 'exited')
    expect(observeTerminalAgentActivity(exited, activity, 'session-1')).toBe(false)
    expect(await personShell(id => observeTerminalAgentActivity(exited, activity, id))).toBe(true)
  })

  it('an exited entry still counts while an agent it superseded runs', async () => {
    // An agent typed inside another (claude running codex) completes first; the outer one still runs.
    const { activity } = service('linux', ['session-1'])
    const exited = hub(['session-1'], 'exited')
    expect(observeTerminalAgentActivity(exited, activity, 'session-1')).toBe(true)
  })

  it.each([
    ['a WSL spawn', 'win32' as const, shell('wsl.exe', { runtimeKind: 'wsl' })],
    ['a shell other than bash or zsh', 'linux' as const, shell('/usr/bin/fish')],
    [
      'a non-interactive command',
      'linux' as const,
      shell('/bin/bash', { interactiveShell: false }),
    ],
  ])('%s is not observed: unknown, never the person’s shell', async (_name, platform, command) => {
    const { activity } = service(platform)
    await spawned(activity, command)
    expect(activity.observedShell('session-1')).toBeNull()
    expect(observeTerminalAgentActivity(hub(), activity, 'session-1')).toBeUndefined()
    expect(await personShell(id => observeTerminalAgentActivity(hub(), activity, id))).toBe(false)
  })

  it('a failed environment preparation is not observed: unknown, never the person’s shell', async () => {
    const { activity, ensure } = service()
    ensure.mockRejectedValueOnce(new Error('assets unavailable'))
    await spawned(activity, shell('/bin/bash'))
    expect(activity.observedShell('session-1')).toBeNull()
    expect(await personShell(id => observeTerminalAgentActivity(hub(), activity, id))).toBe(false)
  })

  it('a session this Worker did not spawn (a restart, a remote Worker) is unknown', async () => {
    const { activity } = service()
    expect(observeTerminalAgentActivity(hub(), activity, 'session-1')).toBeUndefined()
    expect(observeTerminalAgentActivity(hub(), undefined, 'session-1')).toBeUndefined()
  })

  it('forgets the observation once the session’s launch artifacts are released', async () => {
    const { activity } = service()
    const prepared = await spawned(activity, shell('/bin/zsh'))
    await prepared.dispose()
    expect(activity.observedShell('session-1')).toBeNull()
  })
})
