import { describe, expect, it } from 'vitest'
import { AgentLaunchArtifactScope } from '../../../src/contexts/agent/application/services/AgentLaunchArtifactScope'
import { createBuiltinAgentProviderContributions } from '../../../src/contexts/agent/infrastructure/providers/catalog/BuiltinAgentProviderCatalog'
import { resolveTerminalAgentInvocationArguments } from '../../../src/contexts/agent/infrastructure/terminal-activity/TerminalAgentInvocationArguments'
import { createTestAgentLaunchArtifactRoot } from '../../support/agentLaunchArtifactRoot'

// A typed `opencode` or `kimi` is adopted by the terminal shim so the terminal is known to host an
// agent (its control level), and the line runs exactly as typed.
describe('terminal shim adoption of opencode and kimi', () => {
  const contributions = createBuiltinAgentProviderContributions({
    artifactRoot: createTestAgentLaunchArtifactRoot(),
  })
  const byId = (id: string) => contributions.find(contribution => contribution.descriptor.id === id)

  it.each(['opencode', 'kimi'])('runs a typed %s as typed', async id => {
    const artifacts = new AgentLaunchArtifactScope()
    const plan = await byId(id)!.hookInjection!.prepareHookInjection({
      arguments: ['--model', 'x'],
      artifacts,
      environment: { PATH: '/usr/bin' },
      workspaceDirectory: '/tmp/workspace',
    })
    expect(plan).toEqual({ args: [], env: {}, hookInstallState: 'skipped' })
  })

  it('leaves gemini unadopted', () => {
    expect(byId('gemini')!.hookInjection).toBeUndefined()
  })

  it('reads only the launch mode from the typed line', () => {
    const read = (provider: 'opencode' | 'kimi', args: string[]) =>
      resolveTerminalAgentInvocationArguments(provider, args).launchMode
    expect(read('opencode', [])).toBe('new')
    expect(read('opencode', ['-c'])).toBe('resume')
    expect(read('opencode', ['--session', 'ses_1'])).toBe('resume')
    expect(read('opencode', ['--', '-c'])).toBe('new')
    expect(read('kimi', ['-S', 'abc'])).toBe('resume')
    expect(read('kimi', ['--continue'])).toBe('resume')
    expect(read('kimi', ['--resume=abc'])).toBe('resume')
    expect(read('kimi', ['--model', 'k2'])).toBe('new')
    expect(resolveTerminalAgentInvocationArguments('kimi', ['--session', 'abc'])).toEqual({
      launchMode: 'resume',
      expectedResumeSessionId: null,
    })
  })
})
