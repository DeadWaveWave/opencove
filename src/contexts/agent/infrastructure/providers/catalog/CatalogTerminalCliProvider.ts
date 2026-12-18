import { isTerminalAgentShimProvider } from '../../../../../shared/contracts/agentProviderDescriptors'
import type {
  AgentHookInjectionPlanner,
  AgentLaunchPlan,
  AgentProviderDescriptor,
  AgentProviderDetector,
  CreateAgentLaunchPlanCommand,
} from '../../../application/ports/AgentProviderContribution'
import {
  buildAgentLaunchCommand,
  type BuiltinAgentCommandProviderId,
} from '../../cli/AgentCommandFactory'
import { TerminalCliAgentProviderContribution } from '../terminal-cli/TerminalCliContribution'
import type { AgentLaunchArtifactRoot } from '../shared/AgentLaunchArtifactFile'
import { activityOnlyHookInjection } from '../shared/ActivityOnlyHookInjection'
import {
  prepareGeminiResidentPrimer,
  prepareOpenCodeResidentPrimer,
  resolveResidentPrimerWithin,
  type ResidentPrimerSource,
} from '../shared/ResidentPrimerDelivery'

const residentPrimerDelivery = {
  opencode: prepareOpenCodeResidentPrimer,
  gemini: prepareGeminiResidentPrimer,
} as const satisfies Partial<
  Record<BuiltinAgentCommandProviderId, typeof prepareOpenCodeResidentPrimer>
>

export interface CatalogTerminalCliProviderOptions {
  readonly detector?: AgentProviderDetector
  /** Both are required for resident guidance; without them launches are unchanged. */
  readonly artifactRoot?: AgentLaunchArtifactRoot
  readonly residentPrimer?: ResidentPrimerSource
  readonly runtimePlatform?: NodeJS.Platform
}

export class CatalogTerminalCliProvider extends TerminalCliAgentProviderContribution {
  readonly descriptor: AgentProviderDescriptor & { readonly id: BuiltinAgentCommandProviderId }
  /** A typed command the terminal shim adopts (opencode) runs as typed; it is adopted for activity. */
  readonly hookInjection?: AgentHookInjectionPlanner

  private readonly options: CatalogTerminalCliProviderOptions

  constructor(
    descriptor: AgentProviderDescriptor & { readonly id: BuiltinAgentCommandProviderId },
    options: CatalogTerminalCliProviderOptions = {},
  ) {
    super(descriptor.id, descriptor.launch.executable, options)
    this.descriptor = descriptor
    this.options = options
    if (isTerminalAgentShimProvider(descriptor.id)) {
      this.hookInjection = activityOnlyHookInjection
    }
  }

  protected override async createTerminalLaunchPlan(
    command: CreateAgentLaunchPlanCommand,
  ): Promise<AgentLaunchPlan> {
    const plan = buildAgentLaunchCommand({
      provider: this.descriptor.id,
      mode: command.mode,
      prompt: command.prompt,
      model: command.model,
      resumeSessionId: command.resumeSessionId,
      agentFullAccess: command.agentFullAccess,
      opencodeServer: command.opencodeServer,
    })
    return { ...plan, env: await this.prepareResidentPrimer(command) }
  }

  /** Fail-open and launch-scoped: any failure launches exactly as before, with no extra env. */
  private async prepareResidentPrimer(
    command: CreateAgentLaunchPlanCommand,
  ): Promise<Record<string, string>> {
    const deliver =
      this.descriptor.id in residentPrimerDelivery
        ? residentPrimerDelivery[this.descriptor.id as keyof typeof residentPrimerDelivery]
        : undefined
    const { artifactRoot, residentPrimer } = this.options
    // A WSL profile runs the provider in the guest, where host artifact paths do not exist.
    if (!deliver || !artifactRoot || command.profileId?.trim().toLowerCase().startsWith('wsl:')) {
      return {}
    }
    try {
      const primer = await resolveResidentPrimerWithin(residentPrimer, command.residentContext)
      if (!primer) {
        return {}
      }
      return {
        ...(await deliver({
          artifactRoot,
          artifacts: command.artifacts,
          environment: command.environment ?? process.env,
          primer,
          platform: this.options.runtimePlatform ?? process.platform,
        })),
      }
    } catch {
      return {}
    }
  }
}
