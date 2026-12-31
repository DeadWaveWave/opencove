import { join } from 'node:path'
import { AGENT_PROVIDER_DESCRIPTORS } from '../../../../../shared/contracts/agentProviderDescriptors'
import type { AgentProviderId } from '../../../../../shared/contracts/dto'
import { AGENT_PROVIDER_IDS } from '../../../../../shared/contracts/dto/agent'
import type { AgentHookChannel } from '../../../../../shared/runtime/agentHook/agentHookChannel'
import type {
  AgentProviderContribution,
  AgentProviderDescriptor,
} from '../../../application/ports/AgentProviderContribution'
import { AntigravityAgentProviderContribution } from '../antigravity/AntigravityAgentProviderContribution'
import { AntigravityGlobalHookInstaller } from '../antigravity/AntigravityGlobalHookInstaller'
import { ClaudeCodeAgentProviderContribution } from '../claude-code/ClaudeCodeAgentProviderContribution'
import { CodexAgentProviderContribution } from '../codex/CodexAgentProviderContribution'
import { CodexSessionFileDiscovery } from '../../cli/CodexSessionFileDiscovery'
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
  /** Resident primer for providers without a hook channel (OpenCode). */
  readonly residentPrimer?: ResidentPrimerSource
  /**
   * Where agy's global SessionStart hook script lives. Only the Worker composition root passes it;
   * without it agy launches get no canvas guidance and `~/.gemini/config/hooks.json` is never touched.
   */
  readonly antigravityGlobalHookDirectory?: string
}

/** Composition roots share one discovery owner between the catalog and the PTY runtime. */
export function createCodexSessionDiscovery(): CodexSessionFileDiscovery {
  return new CodexSessionFileDiscovery()
}

function createAntigravityGlobalHook(
  options: BuiltinAgentProviderCatalogOptions,
): AntigravityGlobalHookInstaller | undefined {
  const scriptDirectory = options.antigravityGlobalHookDirectory
  if (!scriptDirectory || !options.runtimeExecutable) {
    return undefined
  }
  return new AntigravityGlobalHookInstaller({
    scriptDirectory,
    runtimeExecutable: options.runtimeExecutable,
    platform: options.runtimePlatform ?? process.platform,
  })
}

const genericDescriptors = [
  descriptor('opencode', 'opencode', 'https://opencode.ai/docs/'),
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
        globalHook: createAntigravityGlobalHook(options),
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
