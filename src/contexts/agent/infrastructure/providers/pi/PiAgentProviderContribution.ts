import { AGENT_PROVIDER_DESCRIPTORS } from '../../../../../shared/contracts/agentProviderDescriptors'
import { assertProviderInitialPrompt } from '../../../domain/providerInitialPromptPolicy'
import type {
  AgentLaunchPlan,
  AgentProviderDetector,
  CreateAgentLaunchPlanCommand,
  AgentHookInjectionPlanner,
} from '../../../application/ports/AgentProviderContribution'
import {
  TerminalCliAgentProviderContribution,
  type TerminalCliAgentProviderOptions,
} from '../terminal-cli/TerminalCliContribution'

import type { AgentHookChannel } from '../../../../../shared/runtime/agentHook/agentHookChannel'
import { resolveResidentPrimerWithin } from '../shared/ResidentPrimerDelivery'
import {
  createAgentLaunchArtifactFile,
  type AgentLaunchArtifactRoot,
} from '../shared/AgentLaunchArtifactFile'
import { piAgentExtensionSourceWithPrimer } from './PiAgentStatusExtension'

const piLaunch = {
  defaultArguments: [],
  defaultEnvironment: {},
  executable: 'pi',
} as const

export class PiAgentProviderContribution extends TerminalCliAgentProviderContribution {
  readonly descriptor = {
    displayName: AGENT_PROVIDER_DESCRIPTORS['pi'].label,
    documentationUrl: 'https://pi.dev',
    id: 'pi',
    launch: piLaunch,
  } as const

  readonly hookInjection: AgentHookInjectionPlanner
  private readonly channel?: AgentHookChannel

  constructor(options: {
    readonly artifactRoot: AgentLaunchArtifactRoot
    readonly detector?: AgentProviderDetector
    readonly channel?: AgentHookChannel
  }) {
    super('pi', piLaunch.executable, options satisfies TerminalCliAgentProviderOptions)
    this.channel = options.channel
    this.hookInjection = {
      prepareHookInjection: async command => {
        if (!this.channel) {
          return { args: [], env: {}, hookInstallState: 'not_installed' }
        }
        // The observation credential stays 'none': Pi receives the primer in-process, not as a
        // hook reply, so the reply path's eligibility is not needed here.
        const reservation = await this.channel.reserveSpawn()
        if (!reservation.usesHook) {
          return { args: [], env: {}, hookInstallState: reservation.installState }
        }
        command.artifacts.track('pi-hook-reservation', reservation)
        try {
          const primer = await resolveResidentPrimerWithin(
            this.channel.resolveResidentPrimer,
            command.residentContext,
          )
          const extension = await createAgentLaunchArtifactFile(
            options.artifactRoot,
            'opencove-pi-hook-',
            'status.ts',
            piAgentExtensionSourceWithPrimer(primer),
          )
          command.artifacts.track('pi-hook-extension', extension)
          return {
            args: ['-e', extension.path],
            env: reservation.env ?? {},
            hookInstallState: reservation.installState,
            onStarted: reservation.commit,
          }
        } catch {
          await reservation.dispose()
          return { args: [], env: {}, hookInstallState: 'error' }
        }
      },
    }
  }

  protected override async createTerminalLaunchPlan(
    command: CreateAgentLaunchPlanCommand,
  ): Promise<AgentLaunchPlan> {
    const model = normalizeOptionalValue(command.model)
    const resumeSessionId = normalizeOptionalValue(command.resumeSessionId)
    const promptArgument = command.mode === 'new' ? (command.prompt?.trim() ?? '') : ''
    assertProviderInitialPrompt('pi', promptArgument)
    const telemetry = command.profileId?.trim().toLowerCase().startsWith('wsl:')
      ? { args: [], env: {}, hookInstallState: 'skipped' as const, onStarted: undefined }
      : this.channel
        ? await this.hookInjection.prepareHookInjection(command)
        : null
    const args: string[] = [...(telemetry?.args ?? [])]

    if (model) {
      args.push('--model', model)
    }
    if (command.mode === 'resume') {
      args.push(resumeSessionId ? '--session' : '--continue')
      if (resumeSessionId) {
        args.push(resumeSessionId)
      }
    } else {
      if (promptArgument.length > 0) {
        args.push(promptArgument)
      }
    }

    return {
      args,
      command: piLaunch.executable,
      effectiveModel: model,
      env: telemetry?.env ?? {},
      ...(telemetry
        ? { hookInstallState: telemetry.hookInstallState, onStarted: telemetry.onStarted }
        : {}),
      launchMode: command.mode,
      resumeSessionId: command.mode === 'resume' ? resumeSessionId : null,
    }
  }
}

function normalizeOptionalValue(value: string | null | undefined): string | null {
  const normalized = value?.trim() ?? ''
  return normalized.length > 0 ? normalized : null
}
