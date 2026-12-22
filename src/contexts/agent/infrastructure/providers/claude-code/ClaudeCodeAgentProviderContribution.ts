import { AGENT_PROVIDER_DESCRIPTORS } from '../../../../../shared/contracts/agentProviderDescriptors'
import { createClaudePreallowedRules } from './claudePreallowedCommands'
import { managedHookCoverage } from '../shared/ManagedHookCoverage'
import { randomUUID } from 'node:crypto'
import type { AgentHookChannel } from '../../../../../shared/runtime/agentHook/agentHookChannel'
import type {
  AgentProviderContribution,
  AgentProviderDetector,
  CreateAgentLaunchPlanCommand,
} from '../../../application/ports/AgentProviderContribution'
import { buildAgentLaunchCommand } from '../../cli/AgentCommandFactory'
import { ExistingAgentProviderDetector } from '../shared/AgentProviderDetector'
import { createAgentHookRelay } from '../shared/AgentHookRelay'
import {
  createAgentLaunchArtifactFile,
  type AgentLaunchArtifactRoot,
} from '../shared/AgentLaunchArtifactFile'

export interface ClaudeCodeAgentProviderContributionOptions {
  readonly artifactRoot: AgentLaunchArtifactRoot
  readonly channel?: AgentHookChannel
  readonly detector?: AgentProviderDetector
  readonly runtimeExecutable?: string
  readonly runtimePlatform?: NodeJS.Platform
}

export class ClaudeCodeAgentProviderContribution implements AgentProviderContribution {
  readonly prompting = { supported: true, submitDelayMs: 300 } as const
  readonly descriptor = {
    displayName: AGENT_PROVIDER_DESCRIPTORS['claude-code'].label,
    documentationUrl: 'https://docs.anthropic.com/claude/docs/claude-code',
    id: 'claude-code',
    launch: {
      defaultArguments: [],
      defaultEnvironment: {},
      executable: 'claude',
      permission: { arguments: ['--dangerously-skip-permissions'] },
    },
  } as const
  readonly detector: AgentProviderDetector
  readonly hookInjection = {
    prepareHookInjection: async (
      command: Parameters<ClaudeCodeAgentProviderContribution['prepareTelemetry']>[0],
    ) => await this.prepareTelemetry(command),
  }
  readonly launcher = {
    createLaunchPlan: async (command: CreateAgentLaunchPlanCommand) => {
      const telemetry = await this.hookInjection.prepareHookInjection(command)
      const plan = buildAgentLaunchCommand({
        provider: this.descriptor.id,
        mode: command.mode,
        prompt: command.prompt,
        model: command.model,
        resumeSessionId: command.mode === 'new' ? randomUUID() : command.resumeSessionId,
        agentFullAccess: command.agentFullAccess,
        injectedArgs: telemetry.args,
      })
      return {
        ...plan,
        env: telemetry.env,
        hookInstallState: telemetry.hookInstallState,
        hookCoverage: managedHookCoverage(this.descriptor.id, plan.args, telemetry, command),
        ...(telemetry.onStarted ? { onStarted: telemetry.onStarted } : {}),
      }
    },
  }

  private readonly artifactRoot: AgentLaunchArtifactRoot
  private readonly channel?: AgentHookChannel
  private readonly runtimeExecutable: string
  private readonly runtimePlatform: NodeJS.Platform

  constructor(options: ClaudeCodeAgentProviderContributionOptions) {
    this.artifactRoot = options.artifactRoot
    this.channel = options.channel
    this.runtimeExecutable = options.runtimeExecutable ?? process.execPath
    this.runtimePlatform = options.runtimePlatform ?? process.platform
    this.detector = options.detector ?? new ExistingAgentProviderDetector(this.descriptor.id)
  }

  private async prepareTelemetry(
    command: Pick<
      CreateAgentLaunchPlanCommand,
      | 'artifacts'
      | 'executablePathOverride'
      | 'workspaceDirectory'
      | 'environment'
      | 'residentContext'
      | 'isInvocationCurrent'
    >,
  ) {
    if (!this.channel) {
      return {
        args: [],
        env: {},
        hookCoverage: 'none' as const,
        hookInstallState: 'not_installed' as const,
      }
    }
    const reservation = await this.channel.reserveSpawn({
      environment: command.environment,
      residentContext: command.residentContext,
      isInvocationCurrent: command.isInvocationCurrent,
    })
    if (!reservation.usesHook) {
      return {
        args: [],
        env: {},
        hookCoverage: 'none' as const,
        hookInstallState: reservation.installState,
      }
    }
    command.artifacts.track('claude-hook-reservation', reservation)
    const relay = await createAgentHookRelay({
      artifactRoot: this.artifactRoot,
      provider: 'claude',
      runtimeExecutable: this.runtimeExecutable,
      runtimePlatform: this.runtimePlatform,
      artifacts: command.artifacts,
    })
    const settings = await createAgentLaunchArtifactFile(
      this.artifactRoot,
      'opencove-claude-settings-',
      'settings.json',
      JSON.stringify({
        hooks: createClaudeHooks(relay.command, relay.args),
        permissions: { allow: createClaudePreallowedRules() },
      }),
    )
    command.artifacts.track('claude-hook-settings', settings)
    return {
      args: ['--settings', settings.path],
      env: { ...reservation.env },
      hookCoverage: 'lifecycle' as const,
      hookInstallState: reservation.installState,
      onStarted: reservation.commit,
    }
  }
}

// Covers the app runtime's cold start (macOS signature checks, a busy machine) plus the relay's own
// 2-second budget. Hooks stay synchronous: run state relies on provider order at turn boundaries.
const CLAUDE_HOOK_TIMEOUT_SECONDS = 10

function createClaudeHooks(command: string, args: readonly string[]) {
  const handler = {
    hooks: [{ args, command, type: 'command', timeout: CLAUDE_HOOK_TIMEOUT_SECONDS }],
  }
  return {
    SessionStart: [handler],
    Notification: [handler],
    PermissionDenied: [handler],
    PermissionRequest: [handler],
    PostToolUse: [handler],
    PostToolUseFailure: [handler],
    PreCompact: [handler],
    PostCompact: [handler],
    PreToolUse: [handler],
    SessionEnd: [handler],
    Stop: [handler],
    StopFailure: [handler],
    UserPromptSubmit: [handler],
  }
}
