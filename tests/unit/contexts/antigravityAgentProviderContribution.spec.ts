import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentLaunchArtifactScope } from '../../../src/contexts/agent/application/services/AgentLaunchArtifactScope'
import {
  AntigravityAgentProviderContribution,
  readUserTitleCommand,
} from '../../../src/contexts/agent/infrastructure/providers/antigravity/AntigravityAgentProviderContribution'
import type { AgentLaunchArtifactRoot } from '../../../src/contexts/agent/infrastructure/providers/shared/AgentLaunchArtifactFile'
import type { AgentHookChannel } from '../../../src/shared/runtime/agentHook/agentHookChannel'
import { resolveTerminalProviderHintFromCommand } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useNodesStore.terminalProviderHint'
import { buildAdditionalPathSegments } from '../../../src/platform/os/CommandPathSegments'

const CONVERSATION_ID = '0b5e2a4c-7f1d-4c8e-9a3b-2d6f8e1c4a70'
const PROGRAM_STATUS_ENV = { AGY_CLI_OSC7501: 'on', AGY_CLI_OSC7501_MESSAGES: 'brief' }
const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map(cleanup => cleanup()))
})

function launchCommand(overrides: Record<string, unknown> = {}) {
  return {
    artifacts: new AgentLaunchArtifactScope(),
    mode: 'new' as const,
    prompt: 'Explain the change',
    model: null,
    resumeSessionId: null,
    agentFullAccess: false,
    workspaceDirectory: '/tmp/workspace',
    ...overrides,
  }
}

describe('AntigravityAgentProviderContribution', () => {
  it('detects the agy executable through the injected detector', async () => {
    const availability = {
      provider: 'antigravity' as const,
      command: 'agy',
      status: 'available' as const,
      executablePath: '/home/user/.local/bin/agy',
      source: 'path' as const,
      diagnostics: [],
    }
    const detector = { inspect: vi.fn(async () => availability) }
    const provider = new AntigravityAgentProviderContribution({ detector })

    await expect(provider.detector.inspect(null)).resolves.toEqual(availability)
    expect(provider.descriptor).toMatchObject({ id: 'antigravity', displayName: 'Antigravity CLI' })
    expect(provider.descriptor.launch.executable).toBe('agy')
  })

  it('starts an interactive prompt with attached values and turns on OSC 7501', async () => {
    const plan = await new AntigravityAgentProviderContribution().launcher.createLaunchPlan(
      launchCommand({ model: 'gemini-3-pro' }),
    )

    expect(plan).toEqual({
      args: ['--model=gemini-3-pro', '--prompt-interactive=Explain the change'],
      command: 'agy',
      effectiveModel: 'gemini-3-pro',
      env: PROGRAM_STATUS_ENV,
      hookInstallState: 'not_installed',
      launchMode: 'new',
      resumeSessionId: null,
    })
  })

  it('adds no permission flag unless full access is on', async () => {
    const provider = new AntigravityAgentProviderContribution()
    const restricted = await provider.launcher.createLaunchPlan(launchCommand())
    const full = await provider.launcher.createLaunchPlan(launchCommand({ agentFullAccess: true }))

    for (const arg of restricted.args) {
      expect(arg).not.toMatch(/^--(dangerously-skip-permissions|mode|sandbox)\b/u)
    }
    expect(full.args).toEqual([
      '--dangerously-skip-permissions',
      '--prompt-interactive=Explain the change',
    ])
  })

  it('opens an empty session when there is no prompt', async () => {
    const plan = await new AntigravityAgentProviderContribution().launcher.createLaunchPlan(
      launchCommand({ prompt: '  \n ' }),
    )

    expect(plan.args).toEqual([])
    expect(plan.env).toEqual(PROGRAM_STATUS_ENV)
  })

  it('resumes only the bound conversation and ignores any prompt', async () => {
    const plan = await new AntigravityAgentProviderContribution().launcher.createLaunchPlan(
      launchCommand({
        mode: 'resume',
        prompt: 'not sent',
        resumeSessionId: ` ${CONVERSATION_ID} `,
      }),
    )

    expect(plan).toMatchObject({
      args: [`--conversation=${CONVERSATION_ID}`],
      launchMode: 'resume',
      resumeSessionId: CONVERSATION_ID,
    })
  })

  it.each([null, '', 'latest', '--continue', `${CONVERSATION_ID} extra`])(
    'refuses to resume without a conversation id (%j) instead of continuing the latest one',
    async resumeSessionId => {
      await expect(
        new AntigravityAgentProviderContribution().launcher.createLaunchPlan(
          launchCommand({ mode: 'resume', resumeSessionId }),
        ),
      ).rejects.toThrow('antigravity resume requires an explicit conversation id')
    },
  )
})

describe('Antigravity CLI discovery', () => {
  it.each(['agy', 'agy --conversation=x', '/home/user/.local/bin/agy', 'C:\\agy\\bin\\agy.exe'])(
    'recognizes %j as an Antigravity terminal command',
    command => {
      expect(resolveTerminalProviderHintFromCommand(command)).toBe('antigravity')
    },
  )

  it('searches the directories the official installers use', () => {
    expect(buildAdditionalPathSegments('linux', '/home/user', {})).toContain(
      '/home/user/.local/bin',
    )
    const windows = buildAdditionalPathSegments('win32', 'C:/Users/user', {
      LOCALAPPDATA: 'C:\\Users\\user\\AppData\\Local',
    })
    expect(windows.some(segment => /AppData[\\/]Local[\\/]agy[\\/]bin$/u.test(segment))).toBe(true)
  })
})

describe('Antigravity conversation binding', () => {
  function fakeChannel(usesHook = true) {
    const reservation = {
      env: usesHook
        ? {
            OPENCOVE_ANTIGRAVITY_HOOK_ENDPOINT: 'http://127.0.0.1:4100/hooks/antigravity',
            OPENCOVE_ANTIGRAVITY_HOOK_TOKEN: 'token-1',
          }
        : null,
      installState: usesHook ? ('installed' as const) : ('not_installed' as const),
      usesHook,
      commit: vi.fn(),
      dispose: vi.fn(async () => undefined),
    }
    const channel = { reserveSpawn: vi.fn(async () => reservation) } as unknown as AgentHookChannel
    return { channel, reservation }
  }

  async function createProvider(
    channel: AgentHookChannel,
    options: {
      userSettings?: string
      artifactRoot?: string
      globalHook?: { ensure: () => Promise<'installed' | 'declined' | 'unsupported' | 'error'> }
    } = {},
  ) {
    const root = await mkdtemp(join(tmpdir(), 'opencove-agy-binding-'))
    cleanups.push(async () => await rm(root, { recursive: true, force: true }))
    const userSettingsPath = join(root, 'user-settings.json')
    if (options.userSettings !== undefined) {
      await writeFile(userSettingsPath, options.userSettings)
    }
    return new AntigravityAgentProviderContribution({
      channel,
      artifactRoot: (options.artifactRoot ?? join(root, 'launch')) as AgentLaunchArtifactRoot,
      runtimeExecutable: '/opt/OpenCove/opencove',
      runtimePlatform: 'linux',
      userSettingsPath,
      globalHook: options.globalHook,
    })
  }

  it('adds a per-launch title command that relays the conversation, and cleans it up', async () => {
    const { channel, reservation } = fakeChannel()
    const artifacts = new AgentLaunchArtifactScope()
    const provider = await createProvider(channel, {
      userSettings: JSON.stringify({ title: { command: 'printf mine' } }),
    })

    const plan = await provider.launcher.createLaunchPlan(launchCommand({ artifacts }))

    const settingsArgument = plan.args[0]!
    expect(settingsArgument).toMatch(/^--settings=/u)
    expect(plan.args.slice(1)).toEqual(['--prompt-interactive=Explain the change'])
    expect(plan.env).toEqual({ ...PROGRAM_STATUS_ENV, ...reservation.env })
    expect(plan.hookInstallState).toBe('installed')
    expect(plan.onStarted).toBe(reservation.commit)
    const settingsPath = settingsArgument.slice('--settings='.length)
    const settings = JSON.parse(await readFile(settingsPath, 'utf8')) as {
      title: { type: string; command: string }
    }
    expect(Object.keys(settings)).toEqual(['title'])
    expect(settings.title.type).toBe('command')
    const relayPath = /'([^']*relay\.mjs)'$/u.exec(settings.title.command)?.[1]
    expect(settings.title.command).toContain("'ELECTRON_RUN_AS_NODE=1' '/opt/OpenCove/opencove'")
    const relay = await readFile(relayPath!, 'utf8')
    expect(relay).toContain('const userTitleCommand = "printf mine";')
    expect(relay).toContain('const fallbackTitle = "agy";')

    await artifacts.dispose()
    await expect(readFile(settingsPath)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(readFile(relayPath!)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(reservation.dispose).toHaveBeenCalled()
  })

  it('launches without a binding when the channel is not in use', async () => {
    const { channel } = fakeChannel(false)
    const plan = await (
      await createProvider(channel)
    ).launcher.createLaunchPlan(launchCommand({ prompt: '' }))

    expect(plan).toMatchObject({ args: [], env: PROGRAM_STATUS_ENV })
    expect(plan.hookInstallState).toBe('not_installed')
  })

  it('skips the relay inside a WSL profile, where its path does not exist', async () => {
    const { channel } = fakeChannel()
    const plan = await (
      await createProvider(channel)
    ).launcher.createLaunchPlan(launchCommand({ profileId: 'wsl:Ubuntu' }))

    expect(channel.reserveSpawn).not.toHaveBeenCalled()
    expect(plan).toMatchObject({ env: PROGRAM_STATUS_ENV, hookInstallState: 'skipped' })
    expect(plan.args).toEqual(['--prompt-interactive=Explain the change'])
  })

  it('releases the credential and still launches when the launch files cannot be written', async () => {
    const { channel, reservation } = fakeChannel()
    const root = await mkdtemp(join(tmpdir(), 'opencove-agy-blocked-'))
    cleanups.push(async () => await rm(root, { recursive: true, force: true }))
    const blocked = join(root, 'not-a-directory')
    await writeFile(blocked, '')

    const plan = await (
      await createProvider(channel, { artifactRoot: join(blocked, 'launch') })
    ).launcher.createLaunchPlan(launchCommand())

    expect(reservation.dispose).toHaveBeenCalled()
    expect(plan).toMatchObject({ env: PROGRAM_STATUS_ENV, hookInstallState: 'error' })
    expect(plan.args).toEqual(['--prompt-interactive=Explain the change'])
  })

  describe('resident canvas guidance', () => {
    const residentContext = { nodeId: 'node-agy-1' }

    it.each([
      ['installed', residentContext],
      ['declined', 'none'],
      ['unsupported', 'none'],
      ['error', 'none'],
    ] as const)(
      'reserves the launch with the canvas identity only when the global hook is %s',
      async (state, reserved) => {
        const { channel } = fakeChannel()
        const ensure = vi.fn(async () => state)
        const provider = await createProvider(channel, { globalHook: { ensure } })

        await provider.launcher.createLaunchPlan(launchCommand({ residentContext }))

        expect(ensure).toHaveBeenCalledTimes(1)
        expect(channel.reserveSpawn).toHaveBeenCalledWith(
          expect.objectContaining({ residentContext: reserved }),
        )
      },
    )

    it('does not touch the global hook for a launch without guidance', async () => {
      const { channel } = fakeChannel()
      const ensure = vi.fn(async () => 'installed' as const)
      const provider = await createProvider(channel, { globalHook: { ensure } })

      await provider.launcher.createLaunchPlan(launchCommand({ residentContext: 'none' }))

      expect(ensure).not.toHaveBeenCalled()
      expect(channel.reserveSpawn).toHaveBeenCalledWith(
        expect.objectContaining({ residentContext: 'none' }),
      )
    })
  })

  describe('a user-typed agy in a terminal', () => {
    async function prepareTyped(args: readonly string[]) {
      const { channel, reservation } = fakeChannel()
      const artifacts = new AgentLaunchArtifactScope()
      cleanups.push(async () => await artifacts.dispose())
      const provider = await createProvider(channel)
      const plan = await provider.hookInjection.prepareHookInjection({
        arguments: args,
        artifacts,
        environment: {},
        workspaceDirectory: '/work',
      })
      return { channel, plan, reservation }
    }

    it('adopts an interactive session with the same settings file as a managed launch', async () => {
      const { plan, reservation } = await prepareTyped(['--model', 'm', '-c'])

      expect(plan.args).toHaveLength(1)
      expect(plan.args[0]).toMatch(/^--settings=.*settings\.json$/u)
      expect(plan.env).toEqual({ ...PROGRAM_STATUS_ENV, ...reservation.env })
      expect(plan.onStarted).toBe(reservation.commit)
    })

    it.each([[['login']], [['-p', 'hi']], [['--hub']], [['--help']], [['--bogus']]])(
      'runs %j exactly as typed',
      async args => {
        const { channel, plan } = await prepareTyped(args)

        expect(channel.reserveSpawn).not.toHaveBeenCalled()
        expect(plan).toEqual({ args: [], env: {}, hookInstallState: 'skipped' })
      },
    )

    it("keeps run state but no binding when the user's own settings would replace ours", async () => {
      const { channel, plan } = await prepareTyped(['--settings', '{"theme":"dark"}'])

      expect(channel.reserveSpawn).not.toHaveBeenCalled()
      expect(plan).toEqual({ args: [], env: PROGRAM_STATUS_ENV, hookInstallState: 'skipped' })
    })
  })

  it.each([
    ['missing', undefined, null],
    ['not JSON', '{', null],
    ['no title', '{"model":"x"}', null],
    ['disabled', '{"title":{"command":"date","enabled":false}}', null],
    ['blank', '{"title":{"command":"  "}}', null],
    ['boolean', '{"title":true}', null],
    ['set', '{"title":{"type":"command","command":"~/bin/title.sh"}}', '~/bin/title.sh'],
  ] as const)('reads the user title command when it is %s', async (_case, contents, expected) => {
    const root = await mkdtemp(join(tmpdir(), 'opencove-agy-settings-'))
    cleanups.push(async () => await rm(root, { recursive: true, force: true }))
    const path = join(root, 'settings.json')
    if (contents !== undefined) {
      await writeFile(path, contents)
    }
    await expect(readUserTitleCommand(path)).resolves.toBe(expected)
  })
})
