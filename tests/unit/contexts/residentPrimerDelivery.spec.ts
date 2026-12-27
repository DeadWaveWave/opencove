// @vitest-environment node
import { createTestAgentLaunchArtifactRoot } from '../../support/agentLaunchArtifactRoot'
import { readFile, stat } from 'node:fs/promises'
import { describe, expect, it, vi } from 'vitest'
import { createBuiltinAgentProviderContributions } from '../../../src/contexts/agent/infrastructure/providers/catalog/BuiltinAgentProviderCatalog'
import { AgentLaunchArtifactScope } from '../../../src/contexts/agent/application/services/AgentLaunchArtifactScope'
import type { CreateAgentLaunchPlanCommand } from '../../../src/contexts/agent/application/ports/AgentProviderContribution'
import type { ResidentPrimerSource } from '../../../src/contexts/agent/infrastructure/providers/shared/ResidentPrimerDelivery'
import { TEST_RESIDENT_IDENTITY, TEST_RESIDENT_PRIMER } from '../../support/residentIdentity'

const opencodeServer = { hostname: '127.0.0.1', port: 4096 }

async function plan(
  provider: 'opencode' | 'kimi',
  options: {
    source?: ResidentPrimerSource
    command?: Partial<CreateAgentLaunchPlanCommand>
    platform?: NodeJS.Platform
  } = {},
) {
  const source = options.source ?? vi.fn(async () => TEST_RESIDENT_PRIMER)
  const contribution = createBuiltinAgentProviderContributions({
    artifactRoot: createTestAgentLaunchArtifactRoot(),
    residentPrimer: source,
    runtimePlatform: options.platform ?? 'linux',
  }).find(item => item.descriptor.id === provider)!
  const artifacts = new AgentLaunchArtifactScope()
  const result = await contribution.launcher.createLaunchPlan({
    artifacts,
    mode: 'new',
    model: null,
    prompt: '',
    resumeSessionId: null,
    agentFullAccess: true,
    workspaceDirectory: '/tmp/project',
    residentContext: TEST_RESIDENT_IDENTITY,
    ...(provider === 'opencode' ? { opencodeServer } : {}),
    ...options.command,
  })
  artifacts.seal()
  return { result, artifacts, source }
}

async function baseline(provider: 'opencode') {
  const { result, artifacts } = await plan(provider, { source: async () => null })
  await artifacts.dispose()
  return result
}

describe('resident primer delivery for providers without a hook channel', () => {
  it('OpenCode adds one inline-config instructions file and leaves argv unchanged', async () => {
    const { result, artifacts } = await plan('opencode')
    try {
      expect(result.args).toEqual((await baseline('opencode')).args)
      expect(result.args.join(' ')).not.toContain('OpenCove')
      expect(Object.keys(result.env)).toEqual(['OPENCODE_CONFIG_CONTENT'])
      const config = JSON.parse(result.env.OPENCODE_CONFIG_CONTENT!)
      expect(Object.keys(config)).toEqual(['instructions'])
      expect(config.instructions).toHaveLength(1)
      const [path] = config.instructions as string[]
      expect(path.startsWith('/')).toBe(true)
      expect(await readFile(path, 'utf8')).toBe(`${TEST_RESIDENT_PRIMER}\n`)
      expect((await stat(path)).mode & 0o777).toBe(0o600)
      await artifacts.dispose()
      await expect(stat(path)).rejects.toThrow()
    } finally {
      await artifacts.dispose()
    }
  })

  it('OpenCode never replaces a caller-provided inline config', async () => {
    const { result, artifacts } = await plan('opencode', {
      command: { environment: { OPENCODE_CONFIG_CONTENT: '{"model":"example/model"}' } },
    })
    expect(result.env).toEqual({})
    await artifacts.dispose()
  })

  it.each(['opencode'] as const)('%s fails open to the unchanged launch', async provider => {
    const expected = await baseline(provider)
    const cases: {
      source?: ResidentPrimerSource
      command?: Partial<CreateAgentLaunchPlanCommand>
    }[] = [
      { source: async () => Promise.reject(new Error('unavailable')) },
      { source: () => new Promise(() => undefined) },
      { command: { residentContext: 'none' } },
      { command: { residentContext: undefined } },
      { command: { profileId: 'wsl:Ubuntu' } },
    ]
    for (const options of cases) {
      const { result, artifacts } = await plan(provider, options)
      expect(result).toEqual(expected)
      await artifacts.dispose()
    }
  })

  it('Kimi has no verified per-launch mechanism and is launched unchanged', async () => {
    const { result, artifacts, source } = await plan('kimi')
    expect(result.env).toEqual({})
    expect(result.args).toEqual(['--auto'])
    expect(source).not.toHaveBeenCalled()
    await artifacts.dispose()
  })
})
