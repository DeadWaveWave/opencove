import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { AGENT_PROVIDER_DESCRIPTORS } from '../../../../../shared/contracts/agentProviderDescriptors'
import type { AgentHookChannel } from '../../../../../shared/runtime/agentHook/agentHookChannel'
import { assertProviderInitialPrompt } from '../../../domain/providerInitialPromptPolicy'
import type {
  AgentHookInjectionPlan,
  AgentHookInjectionPlanner,
  AgentLaunchPlan,
  AgentProviderDetector,
  CreateAgentLaunchPlanCommand,
  PrepareAgentHookInjectionCommand,
} from '../../../application/ports/AgentProviderContribution'
import { createAgentRelayInvocation } from '../shared/AgentHookRelay'
import {
  createAgentLaunchArtifactFile,
  type AgentLaunchArtifactRoot,
} from '../shared/AgentLaunchArtifactFile'
import {
  TerminalCliAgentProviderContribution,
  type TerminalCliAgentProviderOptions,
} from '../terminal-cli/TerminalCliContribution'
import type { AntigravityGlobalHookInstaller } from './AntigravityGlobalHookInstaller'
import { resolveAntigravityInvocationArguments } from './AntigravityInvocationArguments'
import { antigravityTitleRelaySource } from './AntigravityTitleRelay'

const antigravityLaunch = {
  defaultArguments: [],
  defaultEnvironment: {},
  executable: 'agy',
} as const

/**
 * agy reports its run state as OSC 7501 on its own PTY only when asked to. `brief` keeps the
 * pending command or question text out of each report: OpenCove needs the state, not the content.
 */
export const ANTIGRAVITY_PROGRAM_STATUS_ENVIRONMENT = {
  AGY_CLI_OSC7501: 'on',
  AGY_CLI_OSC7501_MESSAGES: 'brief',
} as const satisfies Readonly<NodeJS.ProcessEnv>

const CONVERSATION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu
const USER_SETTINGS_LIMIT_BYTES = 1024 * 1024

export interface AntigravityAgentProviderOptions {
  readonly detector?: AgentProviderDetector
  /** Without a channel and an artifact root, launches carry no conversation binding. */
  readonly channel?: AgentHookChannel
  readonly artifactRoot?: AgentLaunchArtifactRoot
  readonly runtimeExecutable?: string
  readonly runtimePlatform?: NodeJS.Platform
  /** The user's agy settings, read (never written) for their own title command. */
  readonly userSettingsPath?: string
  /** Keeps agy's global SessionStart hook, which delivers the resident primer. */
  readonly globalHook?: Pick<AntigravityGlobalHookInstaller, 'ensure'>
}

export class AntigravityAgentProviderContribution extends TerminalCliAgentProviderContribution {
  readonly descriptor = {
    displayName: AGENT_PROVIDER_DESCRIPTORS['antigravity'].label,
    documentationUrl: 'https://antigravity.google/docs/cli/reference/',
    id: 'antigravity',
    launch: antigravityLaunch,
  } as const

  readonly hookInjection: AgentHookInjectionPlanner = {
    // A user-typed `agy` reaches here through the terminal shim, which puts the returned args
    // before the user's own.
    prepareHookInjection: async command => {
      const typed = resolveAntigravityInvocationArguments(command.arguments ?? [])
      if (typed.kind === 'passthrough') {
        // A subcommand, a headless or Web UI run, or a line this table cannot read runs as typed.
        return { args: [], env: {}, hookInstallState: 'skipped' }
      }
      if (typed.userSettings) {
        // The user's `--settings` follows ours and replaces it, and the shim cannot drop it: keep
        // run state, leave the conversation unbound.
        return withoutBinding('skipped')
      }
      return await this.prepareLaunchInjection(command)
    },
  }

  private readonly options: AntigravityAgentProviderOptions

  constructor(options: AntigravityAgentProviderOptions = {}) {
    super(
      'antigravity',
      antigravityLaunch.executable,
      options satisfies TerminalCliAgentProviderOptions,
    )
    this.options = options
  }

  protected override async createTerminalLaunchPlan(
    command: CreateAgentLaunchPlanCommand,
  ): Promise<AgentLaunchPlan> {
    const model = normalizeOptionalValue(command.model)
    const resumeSessionId = normalizeOptionalValue(command.resumeSessionId)
    const prompt = command.mode === 'new' ? (command.prompt?.trim() ?? '') : ''
    assertProviderInitialPrompt('antigravity', prompt)
    // `--continue` would pick the most recent conversation in the directory, which may belong to
    // another window: resume only the conversation this node is bound to.
    if (
      command.mode === 'resume' &&
      (!resumeSessionId || !CONVERSATION_ID_PATTERN.test(resumeSessionId))
    ) {
      throw new Error('antigravity resume requires an explicit conversation id')
    }

    // A WSL profile runs agy inside Linux, where the app's relay path does not exist.
    const injection = command.profileId?.trim().toLowerCase().startsWith('wsl:')
      ? withoutBinding('skipped')
      : await this.prepareLaunchInjection(command)

    // Go's flag package reads `--name=value` verbatim, so no prompt or id text can become a flag
    // or a subcommand, whatever it starts with.
    const args: string[] = [...injection.args]
    if (model) {
      args.push(`--model=${model}`)
    }
    if (command.agentFullAccess) {
      args.push('--dangerously-skip-permissions')
    }
    if (command.mode === 'resume') {
      args.push(`--conversation=${resumeSessionId}`)
    } else if (prompt.length > 0) {
      args.push(`--prompt-interactive=${prompt}`)
    }

    return {
      args,
      command: antigravityLaunch.executable,
      effectiveModel: model,
      env: injection.env,
      hookInstallState: injection.hookInstallState,
      ...(injection.onStarted ? { onStarted: injection.onStarted } : {}),
      launchMode: command.mode,
      resumeSessionId: command.mode === 'resume' ? resumeSessionId : null,
    }
  }

  /**
   * Launch material shared by managed and terminal-typed agy: the OSC 7501 switch, plus a per-launch
   * `--settings` file whose `title` command relays the conversation id. agy applies `--settings`
   * to this session only and never saves it, so no user or workspace file is written.
   */
  private async prepareLaunchInjection(
    command: PrepareAgentHookInjectionCommand,
  ): Promise<AgentHookInjectionPlan> {
    const { channel, artifactRoot } = this.options
    if (!channel || !artifactRoot) {
      return withoutBinding('not_installed')
    }
    // The primer reaches agy only through its global SessionStart hook; without a current entry
    // the launch is reserved without a resident context and the hook, if any, gets no reply.
    const wantsPrimer = command.residentContext !== undefined && command.residentContext !== 'none'
    const primerHook = wantsPrimer
      ? ((await this.options.globalHook?.ensure()) ?? 'unsupported')
      : 'unsupported'
    const reservation = await channel.reserveSpawn({
      environment: command.environment,
      isInvocationCurrent: command.isInvocationCurrent,
      residentContext: primerHook === 'installed' ? command.residentContext : 'none',
    })
    if (!reservation.usesHook) {
      return withoutBinding(reservation.installState)
    }
    command.artifacts.track('antigravity-hook-reservation', reservation)
    try {
      const relay = await createAgentRelayInvocation({
        artifactRoot,
        name: 'antigravity',
        script: antigravityTitleRelaySource({
          userTitleCommand: await readUserTitleCommand(
            this.options.userSettingsPath ?? defaultUserSettingsPath(),
          ),
          fallbackTitle: AGENT_PROVIDER_DESCRIPTORS['antigravity'].titlePrefix,
        }),
        runtimeExecutable: this.options.runtimeExecutable ?? process.execPath,
        runtimePlatform: this.options.runtimePlatform ?? process.platform,
        artifacts: command.artifacts,
      })
      const settings = await createAgentLaunchArtifactFile(
        artifactRoot,
        'opencove-antigravity-settings-',
        'settings.json',
        JSON.stringify({ title: { type: 'command', command: relay.shellCommand } }),
      )
      command.artifacts.track('antigravity-hook-settings', settings)
      return {
        args: [`--settings=${settings.path}`],
        env: { ...ANTIGRAVITY_PROGRAM_STATUS_ENVIRONMENT, ...reservation.env },
        hookInstallState: reservation.installState,
        onStarted: reservation.commit,
      }
    } catch {
      await reservation.dispose()
      return withoutBinding('error')
    }
  }
}

function withoutBinding(
  hookInstallState: AgentHookInjectionPlan['hookInstallState'],
): AgentHookInjectionPlan {
  return { args: [], env: { ...ANTIGRAVITY_PROGRAM_STATUS_ENVIRONMENT }, hookInstallState }
}

function defaultUserSettingsPath(): string {
  return join(homedir(), '.gemini', 'antigravity-cli', 'settings.json')
}

/**
 * The per-launch title command replaces the user's own for this session, so the relay runs theirs
 * and prints its output. A missing, unreadable or disabled setting means there is none.
 */
export async function readUserTitleCommand(settingsPath: string): Promise<string | null> {
  let text: string
  try {
    const buffer = await readFile(settingsPath)
    if (buffer.length > USER_SETTINGS_LIMIT_BYTES) {
      return null
    }
    text = buffer.toString('utf8')
  } catch {
    return null
  }
  let settings: unknown
  try {
    settings = JSON.parse(text)
  } catch {
    return null
  }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    return null
  }
  const title = (settings as Record<string, unknown>).title
  if (!title || typeof title !== 'object' || Array.isArray(title)) {
    return null
  }
  const { command, enabled } = title as Record<string, unknown>
  if (enabled === false || typeof command !== 'string' || command.trim().length === 0) {
    return null
  }
  return command
}

function normalizeOptionalValue(value: string | null | undefined): string | null {
  const normalized = value?.trim() ?? ''
  return normalized.length > 0 ? normalized : null
}
