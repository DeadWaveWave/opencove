import { join } from 'node:path'
import { AGENT_PROVIDER_DESCRIPTORS } from '../../../../../shared/contracts/agentProviderDescriptors'
import { AGENT_PROVIDER_IDS, type AgentProviderId } from '../../../../../shared/contracts/dto'
import type { AgentHookChannel } from '../../../../../shared/runtime/agentHook/agentHookChannel'
import type {
  AgentProviderContribution,
  AgentProviderDescriptor,
} from '../../../application/ports/AgentProviderContribution'
import { AntigravityAgentProviderContribution } from '../antigravity/AntigravityAgentProviderContribution'
import { ClaudeCodeAgentProviderContribution } from '../claude-code/ClaudeCodeAgentProviderContribution'
import { CodexAgentProviderContribution } from '../codex/CodexAgentProviderContribution'
import type { CodexSessionFileDiscovery } from '../../cli/CodexSessionFileDiscovery'
import { KimiAgentProviderContribution } from '../kimi/KimiAgentProviderContribution'
import { PiAgentProviderContribution } from '../pi/PiAgentProviderContribution'
import { CatalogTerminalCliProvider } from './CatalogTerminalCliProvider'
import type { BuiltinAgentCommandProviderId } from '../../cli/AgentCommandFactory'
import type { AgentLaunchArtifactRoot } from '../shared/AgentLaunchArtifactFile'
import type { ResidentPrimerSource } from '../shared/ResidentPrimerDelivery'

export function createAgentLaunchArtifactRoot(userDataPath: string): AgentLaunchArtifactRoot {
  if (!userDataPath.trim()) {
    throw new Error('Agent launch artifacts require a user-data directory.')
  }
  return join(userDataPath, 'runtime', 'agent-launch') as AgentLaunchArtifactRoot
}

export interface BuiltinAgentProviderCatalogOptions {
  readonly artifactRoot: AgentLaunchArtifactRoot
  readonly appVersion?: string | null
  readonly channels?: Partial<Record<AgentProviderId, AgentHookChannel>>
  readonly runtimeExecutable?: string
  readonly runtimePlatform?: NodeJS.Platform
  readonly codexSessionDiscovery?: CodexSessionFileDiscovery
  /** Resident primer for providers without a hook channel (OpenCode, Gemini). */
  readonly residentPrimer?: ResidentPrimerSource
}

const genericDescriptors = [
  descriptor('opencode', 'opencode', 'https://opencode.ai/docs/'),
  descriptor('gemini', 'gemini', 'https://github.com/google-gemini/gemini-cli', {
    arguments: ['--yolo'],
  }),
] as const satisfies readonly AgentProviderDescriptor[]

export function createBuiltinAgentProviderContributions(
  options: BuiltinAgentProviderCatalogOptions,
): readonly AgentProviderContribution[] {
  const formal = new Map<AgentProviderId, AgentProviderContribution>([
    [
      'claude-code',
      new ClaudeCodeAgentProviderContribution({
        artifactRoot: options.artifactRoot,
        channel: options.channels?.['claude-code'],
        runtimeExecutable: options.runtimeExecutable,
      }),
    ],
    [
      'codex',
      new CodexAgentProviderContribution({
        artifactRoot: options.artifactRoot,
        channel: options.channels?.codex,
        clientVersion: options.appVersion,
        runtimeExecutable: options.runtimeExecutable,
        runtimePlatform: options.runtimePlatform,
        sessionDiscovery: options.codexSessionDiscovery,
      }),
    ],
    [
      'pi',
      new PiAgentProviderContribution({
        artifactRoot: options.artifactRoot,
        channel: options.channels?.pi,
      }),
    ],
    ['kimi', new KimiAgentProviderContribution()],
    [
      'antigravity',
      new AntigravityAgentProviderContribution({
        artifactRoot: options.artifactRoot,
        channel: options.channels?.antigravity,
        runtimeExecutable: options.runtimeExecutable,
        runtimePlatform: options.runtimePlatform,
      }),
    ],
  ])
  const generic = new Map<AgentProviderId, AgentProviderContribution>(
    genericDescriptors.map(entry => [
      entry.id,
      new CatalogTerminalCliProvider(entry, {
        artifactRoot: options.artifactRoot,
        residentPrimer: options.residentPrimer,
        runtimePlatform: options.runtimePlatform,
      }),
    ]),
  )
  return resolveAgentProviderCatalog(AGENT_PROVIDER_IDS, formal, generic)
}

export function resolveAgentProviderCatalog(
  providerIds: readonly AgentProviderId[],
  formal: ReadonlyMap<AgentProviderId, AgentProviderContribution>,
  generic: ReadonlyMap<AgentProviderId, AgentProviderContribution>,
): readonly AgentProviderContribution[] {
  return providerIds.map(providerId => {
    const contribution = formal.get(providerId) ?? generic.get(providerId)
    if (!contribution) {
      throw new Error(`Missing built-in Agent Provider: ${providerId}`)
    }
    return contribution
  })
}

function descriptor<TId extends BuiltinAgentCommandProviderId>(
  id: TId,
  executable: string,
  documentationUrl: string,
  permission?: AgentProviderDescriptor['launch']['permission'],
): AgentProviderDescriptor & { readonly id: TId } {
  return {
    displayName: AGENT_PROVIDER_DESCRIPTORS[id].label,
    documentationUrl,
    id,
    launch: {
      defaultArguments: [],
      defaultEnvironment: {},
      executable,
      ...(permission ? { permission } : {}),
    },
  }
}
