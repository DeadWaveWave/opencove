import { describe, expect, it, vi } from 'vitest'
import { AgentLaunchArtifactScope } from '../../../src/contexts/agent/application/services/AgentLaunchArtifactScope'
import { AntigravityAgentProviderContribution } from '../../../src/contexts/agent/infrastructure/providers/antigravity/AntigravityAgentProviderContribution'
import { resolveTerminalProviderHintFromCommand } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useNodesStore.terminalProviderHint'
import { buildAdditionalPathSegments } from '../../../src/platform/os/CommandPathSegments'

const CONVERSATION_ID = '0b5e2a4c-7f1d-4c8e-9a3b-2d6f8e1c4a70'
const PROGRAM_STATUS_ENV = { AGY_CLI_OSC7501: 'on', AGY_CLI_OSC7501_MESSAGES: 'brief' }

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
