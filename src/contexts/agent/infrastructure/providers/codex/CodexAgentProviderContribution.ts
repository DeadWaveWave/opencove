import type { ResidentContext } from '../../../../../shared/runtime/agentHook/residentContext'
import type { AgentLaunchArtifactRoot } from '../shared/AgentLaunchArtifactFile'
import { AGENT_PROVIDER_DESCRIPTORS } from '../../../../../shared/contracts/agentProviderDescriptors'
import { managedHookCoverage } from '../shared/ManagedHookCoverage'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import type { AgentHookChannel } from '../../../../../shared/runtime/agentHook/agentHookChannel'
import type {
  AgentProviderContribution,
  AgentProviderDetector,
  CreateAgentLaunchPlanCommand,
} from '../../../application/ports/AgentProviderContribution'
import { buildAgentLaunchCommand } from '../../cli/AgentCommandFactory'
import { CodexSessionFileDiscovery } from '../../cli/CodexSessionFileDiscovery'
import { resolveCodexInvocationArguments } from '../../cli/CodexInvocationArguments'
import { ExistingAgentProviderDetector } from '../shared/AgentProviderDetector'
import { createAgentHookRelay, type AgentHookRelayInvocation } from '../shared/AgentHookRelay'
import { resolveCodexHookTrust, type CodexHookTrustResolver } from './CodexHookTrustResolver'
import { serializeCodexTomlString, serializeCodexTomlStringArray } from './CodexTomlConfiguration'

const codexDaemonSocketConnectTimeoutMs = 50

const codexHookEvents = [
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PermissionRequest',
  'PostToolUse',
  'SubagentStart',
  'SubagentStop',
  'Stop',
  'SessionEnd',
] as const

export interface CodexAgentProviderContributionOptions {
  readonly artifactRoot: AgentLaunchArtifactRoot
  readonly submitDelayMs?: number
  readonly channel?: AgentHookChannel
  readonly clientVersion?: string | null
  readonly detector?: AgentProviderDetector
  readonly hookTrustResolver?: CodexHookTrustResolver
  readonly runtimeExecutable?: string
  readonly runtimePlatform?: NodeJS.Platform
  readonly sessionDiscovery?: CodexSessionFileDiscovery
}

export class CodexAgentProviderContribution implements AgentProviderContribution {
  readonly prompting: { supported: true; submitDelayMs: number }
  readonly descriptor = {
    displayName: AGENT_PROVIDER_DESCRIPTORS['codex'].label,
    documentationUrl: 'https://developers.openai.com/codex/cli/',
    id: 'codex',
    launch: {
      defaultArguments: [],
      defaultEnvironment: {},
      executable: 'codex',
      permission: { arguments: ['--dangerously-bypass-approvals-and-sandbox'] },
    },
  } as const
  readonly detector: AgentProviderDetector
  readonly hookInjection = {
    prepareHookInjection: async (
      command: Parameters<CodexAgentProviderContribution['prepareTelemetry']>[0],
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
        resumeSessionId: command.resumeSessionId,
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
  private readonly clientVersion: string
  private readonly hookTrustResolver: CodexHookTrustResolver
  private readonly runtimeExecutable: string
  private readonly runtimePlatform: NodeJS.Platform
  private readonly sessionDiscovery: CodexSessionFileDiscovery

  constructor(options: CodexAgentProviderContributionOptions) {
    this.artifactRoot = options.artifactRoot
    this.prompting = { supported: true, submitDelayMs: options.submitDelayMs ?? 300 }
    this.channel = options.channel
    this.clientVersion = normalizeCodexClientVersion(options.clientVersion)
    this.hookTrustResolver = options.hookTrustResolver ?? resolveCodexHookTrust
    this.runtimeExecutable = options.runtimeExecutable ?? process.execPath
    this.runtimePlatform = options.runtimePlatform ?? process.platform
    this.sessionDiscovery = options.sessionDiscovery ?? new CodexSessionFileDiscovery()
    this.detector = options.detector ?? new ExistingAgentProviderDetector(this.descriptor.id)
  }

  private async prepareTelemetry(
    command: Pick<
      CreateAgentLaunchPlanCommand,
      'artifacts' | 'executablePathOverride' | 'workspaceDirectory'
    > & {
      readonly residentContext?: ResidentContext
      readonly isInvocationCurrent?: () => boolean
      readonly codexReuseRunningAppServer?: boolean
      readonly environment?: Readonly<NodeJS.ProcessEnv>
      readonly resumeSessionId?: string | null
      readonly arguments?: readonly string[]
    },
  ) {
    if (this.runtimePlatform === 'win32') {
      const invocation = command.arguments
        ? resolveCodexInvocationArguments(command.arguments, command.workspaceDirectory)
        : {
            cwd: command.workspaceDirectory,
            resumeSessionId: command.resumeSessionId,
            discoverNewSession: true,
          }
      const discovery = command.artifacts.track(
        'codex-session-file-discovery',
        this.sessionDiscovery.reserve({
          ...invocation,
          environment: command.environment,
        }),
      )
      return {
        args: [],
        env: {},
        hookCoverage: 'none' as const,
        hookInstallState: 'not_required' as const,
        onStarted: discovery.start,
      }
    }
    if (!this.channel) {
      return {
        args: [],
        env: {},
        hookCoverage: 'none' as const,
        hookInstallState: 'not_installed' as const,
      }
    }
    await this.channel.start()
    const installState = this.channel.getInstallState()
    if (installState !== 'installed') {
      return { args: [], env: {}, hookCoverage: 'none' as const, hookInstallState: installState }
    }
    if (
      command.codexReuseRunningAppServer === true &&
      (await shouldDeferToCodexDaemon(command.environment ?? {}))
    ) {
      // A shared daemon cannot adopt this invocation's hooks or resident context.
      const reservation = command.artifacts.track(
        'codex-hook-reservation',
        await this.channel.reserveSpawn(),
      )
      return {
        args: [],
        env: reservation.env ?? {},
        hookCoverage: 'none' as const,
        hookInstallState: reservation.usesHook ? ('skipped' as const) : reservation.installState,
        onStarted: reservation.commit,
      }
    }
    const relay = await createAgentHookRelay({
      artifactRoot: this.artifactRoot,
      provider: 'codex',
      runtimeExecutable: this.runtimeExecutable,
      runtimePlatform: this.runtimePlatform,
      artifacts: command.artifacts,
    })
    const hook = createCodexHooks(relay, this.runtimePlatform)
    let trust: string | null = null
    try {
      trust = await this.hookTrustResolver({
        clientVersion: this.clientVersion,
        executable: command.executablePathOverride ?? this.descriptor.launch.executable,
        environment: command.environment,
        hookCommand: hook.command,
        hookConfigurations: hook.configurations,
        workspaceDirectory: command.workspaceDirectory,
      })
    } catch {
      // Without trust Codex runs no lifecycle hook; the notify bridge below still reports turns.
    }
    // The notify bridge: Codex starts this program at the end of every turn, whatever its version and
    // its hook trust. It is the only report when that trust cannot be resolved ('notify_only').
    const notify = `notify=${serializeCodexTomlStringArray(
      [relay.command, ...relay.args],
      this.runtimePlatform,
    )}`
    const reservation = command.artifacts.track(
      'codex-hook-reservation',
      await this.channel.reserveSpawn({
        residentContext: trust ? command.residentContext : 'none',
        isInvocationCurrent: command.isInvocationCurrent,
      }),
    )
    if (!reservation.usesHook) {
      return {
        args: [],
        env: {},
        hookCoverage: 'none' as const,
        hookInstallState: reservation.installState,
      }
    }
    return {
      args: [
        ...(trust ? hook.configurations.flatMap(configuration => ['--config', configuration]) : []),
        ...(trust ? ['--config', trust] : []),
        '--config',
        notify,
      ],
      env: { ...reservation.env },
      hookCoverage: trust ? ('lifecycle' as const) : ('notify_only' as const),
      hookInstallState: reservation.installState,
      onStarted: reservation.commit,
    }
  }
}

function normalizeCodexClientVersion(value: string | null | undefined): string {
  const normalized = value?.trim() ?? ''
  return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(normalized) ? normalized : '0.0.0'
}

function resolveCodexHome(environment: Readonly<NodeJS.ProcessEnv>): string | null {
  const override = environment.CODEX_HOME?.trim()
  if (override) {
    return isAbsolute(override) ? override : null
  }
  const home = homedir()
  return home ? join(home, '.codex') : null
}

function canConnectToCodexDaemonSocket(socketPath: string): Promise<boolean> {
  return new Promise(resolveCanConnect => {
    const socket = connect(socketPath)
    const finish = (canConnect: boolean): void => {
      socket.removeAllListeners()
      socket.destroy()
      resolveCanConnect(canConnect)
    }
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
    socket.setTimeout(codexDaemonSocketConnectTimeoutMs, () => finish(false))
  })
}

async function shouldDeferToCodexDaemon(
  environment: Readonly<NodeJS.ProcessEnv>,
): Promise<boolean> {
  if (process.platform === 'win32') {
    return false
  }
  const codexHome = resolveCodexHome(environment)
  if (!codexHome) {
    return false
  }
  const socketPath = join(codexHome, 'app-server-control', 'app-server-control.sock')
  return canConnectToCodexDaemonSocket(socketPath)
}

function createCodexHooks(relay: AgentHookRelayInvocation, runtimePlatform: NodeJS.Platform) {
  const command = relay.shellCommand
  const serialize = (value: string): string => serializeCodexTomlString(value, runtimePlatform)
  const handler = [
    `{hooks=[{type=${serialize('command')},command=${serialize(command)},`,
    ...(runtimePlatform === 'win32' ? [`commandWindows=${serialize(command)},`] : []),
    'timeout=3}]}',
  ].join('')
  return {
    command,
    configurations: codexHookEvents.map(eventName => `hooks.${eventName}=[${handler}]`),
  }
}
