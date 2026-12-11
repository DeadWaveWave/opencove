// @vitest-environment node
import { createTestAgentLaunchArtifactRoot } from '../../support/agentLaunchArtifactRoot'
import { readFile, stat } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { createPiHookChannel } from '../../../src/app/main/controlSurface/agentHook/piHookChannel'
import { PiAgentProviderContribution } from '../../../src/contexts/agent/infrastructure/providers/pi/PiAgentProviderContribution'
import { AgentLaunchArtifactScope } from '../../../src/contexts/agent/application/services/AgentLaunchArtifactScope'
import {
  piAgentExtensionSourceWithPrimer,
  piAgentStatusExtensionSource,
} from '../../../src/contexts/agent/infrastructure/providers/pi/PiAgentStatusExtension'
import {
  TEST_RESIDENT_IDENTITY,
  TEST_RESIDENT_PRIMER,
  TEST_RESIDENT_SETTINGS,
} from '../../support/residentIdentity'
import type { ResidentContextSettings } from '../../../src/shared/runtime/agentHook/residentContext'

async function launchWithPrimer(options: {
  settings: () => Promise<ResidentContextSettings | null>
  residentContext?: typeof TEST_RESIDENT_IDENTITY | 'none'
  via?: 'managed' | 'shell'
}) {
  const channel = createPiHookChannel()
  channel.setResidentContextSettings!(options.settings)
  const provider = new PiAgentProviderContribution({
    artifactRoot: createTestAgentLaunchArtifactRoot(),
    channel,
  })
  const artifacts = new AgentLaunchArtifactScope()
  try {
    const residentContext = options.residentContext ?? TEST_RESIDENT_IDENTITY
    const args =
      options.via === 'shell'
        ? (
            await provider.hookInjection.prepareHookInjection({
              residentContext,
              artifacts,
              workspaceDirectory: '/tmp/project',
            })
          ).args
        : (
            await provider.launcher.createLaunchPlan({
              artifacts,
              residentContext,
              mode: 'new',
              model: null,
              resumeSessionId: null,
              agentFullAccess: false,
              workspaceDirectory: '/tmp/project',
              prompt: 'hello',
            })
          ).args
    expect(args[0]).toBe('-e')
    return await readFile(args[1], 'utf8')
  } finally {
    artifacts.seal()
    await artifacts.dispose()
    await channel.dispose()
  }
}

describe('Pi launch-scoped hook injection', () => {
  it.each(['wsl:Ubuntu', ' WSL:Ubuntu '])(
    'does not inject host credentials or extension paths into a WSL profile %s',
    async profileId => {
      const channel = createPiHookChannel()
      const provider = new PiAgentProviderContribution({
        artifactRoot: createTestAgentLaunchArtifactRoot(),
        channel,
      })
      const artifacts = new AgentLaunchArtifactScope()
      try {
        const plan = await provider.launcher.createLaunchPlan({
          artifacts,
          mode: 'new',
          model: null,
          resumeSessionId: null,
          agentFullAccess: false,
          workspaceDirectory: 'C:\\project',
          profileId,
          prompt: 'hello',
        })
        expect(plan.args).toEqual(['hello'])
        expect(plan.env).toEqual({})
        expect(plan.hookInstallState).toBe('skipped')
        expect(channel.getEndpoint()).toBeNull()
      } finally {
        artifacts.seal()
        await artifacts.dispose()
        await channel.dispose()
      }
    },
  )

  it('shares injection across managed launch and shell invocation and owns artifact cleanup', async () => {
    const channel = createPiHookChannel()
    const provider = new PiAgentProviderContribution({
      artifactRoot: createTestAgentLaunchArtifactRoot(),
      channel,
    })
    const artifacts = new AgentLaunchArtifactScope()
    try {
      const plan = await provider.launcher.createLaunchPlan({
        artifacts,
        mode: 'resume',
        model: null,
        resumeSessionId: '/custom/session.jsonl',
        agentFullAccess: false,
        workspaceDirectory: '/tmp/project',
      })
      expect(plan.args.slice(0, 1)).toEqual(['-e'])
      expect(plan.args.slice(2)).toEqual(['--session', '/custom/session.jsonl'])
      expect(await readFile(plan.args[1], 'utf8')).toBe(piAgentStatusExtensionSource)
      expect((await stat(plan.args[1])).mode & 0o777).toBe(0o600)
      expect(plan.env.OPENCOVE_PI_HOOK_TOKEN).toBeTruthy()
      expect(plan.hookInstallState).toBe('installed')
      plan.onStarted?.('pty')
      artifacts.seal()
      await artifacts.dispose()
      await expect(stat(plan.args[1])).rejects.toThrow()
    } finally {
      artifacts.seal()
      await artifacts.dispose()
      await channel.dispose()
    }
  })

  it.each(['managed', 'shell'] as const)(
    'embeds the primer for an eligible canvas launch (%s) and never puts it in argv',
    async via => {
      const source = await launchWithPrimer({ settings: async () => TEST_RESIDENT_SETTINGS, via })
      expect(source).toBe(piAgentExtensionSourceWithPrimer(TEST_RESIDENT_PRIMER))
      expect(source).toContain(JSON.stringify(TEST_RESIDENT_PRIMER))
    },
  )

  it('applies the operator level from the Worker setting', async () => {
    const source = await launchWithPrimer({ settings: async () => ({ controlLevel: 'operator' }) })
    expect(source).toContain('plugins and settings')
  })

  it.each([
    ['Off', async () => null],
    ['a failed setting read', async () => Promise.reject(new Error('unavailable'))],
  ] as const)('fails open to the plain extension for %s', async (_label, settings) => {
    expect(await launchWithPrimer({ settings })).toBe(piAgentStatusExtensionSource)
  })

  it('does not embed the primer for an ineligible launch', async () => {
    expect(
      await launchWithPrimer({
        settings: async () => TEST_RESIDENT_SETTINGS,
        residentContext: 'none',
      }),
    ).toBe(piAgentStatusExtensionSource)
  })

  it('does not wait more than the reply budget for a slow setting read', async () => {
    const started = Date.now()
    const source = await launchWithPrimer({ settings: () => new Promise(() => undefined) })
    expect(source).toBe(piAgentStatusExtensionSource)
    expect(Date.now() - started).toBeLessThan(2_000)
  })
})
