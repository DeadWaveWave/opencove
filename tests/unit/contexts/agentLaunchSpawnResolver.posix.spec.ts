import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildAdditionalPathSegments } from '../../../src/platform/os/CommandPathSegments'

const { getCommandExecutionEnvironmentMock } = vi.hoisted(() => ({
  getCommandExecutionEnvironmentMock: vi.fn(),
}))

vi.mock('../../../src/platform/os/CommandEnvironmentService', () => ({
  getCommandExecutionEnvironment: getCommandExecutionEnvironmentMock,
}))

vi.mock('../../../src/platform/os/HomeDirectory', () => ({
  resolveHomeDirectory: () => '/home/dev',
}))

const originalPlatform = process.platform

afterEach(() => {
  Object.defineProperty(process, 'platform', {
    value: originalPlatform,
    configurable: true,
  })
  vi.clearAllMocks()
  vi.resetModules()
})

describe('AgentLaunchSpawnResolver on POSIX', () => {
  it('preserves the hydrated command PATH when launch env supplies its own PATH', async () => {
    Object.defineProperty(process, 'platform', {
      value: 'linux',
      configurable: true,
    })
    getCommandExecutionEnvironmentMock.mockResolvedValue({
      PATH: '/tmp/only:/usr/bin:/bin',
      CUSTOM_FLAG: '1',
    })

    const { resolveAgentLaunchSpawn } =
      await import('../../../src/contexts/agent/infrastructure/cli/AgentLaunchSpawnResolver')

    const result = await resolveAgentLaunchSpawn({
      cwd: '/repo',
      profileId: null,
      command: 'codex',
      args: ['--model', 'gpt-5.2-codex'],
      env: { PATH: '/tmp/only' },
    })

    expect(getCommandExecutionEnvironmentMock).toHaveBeenCalledWith({ PATH: '/tmp/only' })
    expect(result).toMatchObject({
      command: 'codex',
      args: ['--model', 'gpt-5.2-codex'],
      cwd: '/repo',
      profileId: null,
      runtimeKind: 'posix',
    })
    expect(result.env.PATH).toMatch(/^\/tmp\/only:\/usr\/bin:\/bin(:|$)/)
    expect(result.env.CUSTOM_FLAG).toBe('1')
  })

  // An agent the app shows as installed must also start: both look in the same directories.
  it('starts an agent from every directory it is looked up in, after those of the login shell', async () => {
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
    getCommandExecutionEnvironmentMock.mockResolvedValue({
      PATH: '/opt/tools:/home/dev/.local/bin:/usr/bin',
    })

    const { resolveAgentLaunchSpawn } =
      await import('../../../src/contexts/agent/infrastructure/cli/AgentLaunchSpawnResolver')
    const { env } = await resolveAgentLaunchSpawn({ cwd: '/repo', command: 'claude', args: [] })
    const path = env.PATH!.split(':')

    expect(path.slice(0, 3)).toEqual(['/opt/tools', '/home/dev/.local/bin', '/usr/bin'])
    expect(path).toEqual(expect.arrayContaining(buildAdditionalPathSegments('linux', '/home/dev')))
    expect(new Set(path).size).toBe(path.length)
  })
})
