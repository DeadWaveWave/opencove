import type {
  AgentProviderId,
  InstallAgentProviderResult,
  ListAgentModelsResult,
  ListAgentSessionsInput,
  ListAgentSessionsResult,
  ListInstalledAgentProvidersResult,
  TerminalRuntimeKind,
} from '../../../../shared/contracts/dto'
import type { CommandFileArgument } from '../../../../shared/types/commandFileArgument'
import type { AgentProviderContribution } from './AgentProviderContribution'

export interface AgentCommandInvocation {
  command: string
  args: string[]
}

export interface AgentLaunchSpawnRequest {
  cwd: string
  profileId?: string | null
  command: string
  args: string[]
  fileArguments?: readonly CommandFileArgument[]
  executablePathOverride?: string | null
  env?: NodeJS.ProcessEnv
}

export interface AgentLaunchSpawn {
  command: string
  /** Private process argv; use the public command projection for responses and session metadata. */
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
  profileId: string | null
  runtimeKind: TerminalRuntimeKind
  /** Logical command for public metadata when platform argv contains private env values. */
  publicCommand?: AgentCommandInvocation
}

export interface AgentSessionLookup {
  provider: AgentProviderId
  cwd: string
  startedAtMs: number
  timeoutMs?: number
}

/**
 * The technical services the agent main-process IPC handlers call. The main composition root
 * implements them with the agent infrastructure and the platform services.
 */
export interface AgentMainIpcPorts {
  /** Raw persisted settings of the app state, normalized by the caller. */
  readPersistedSettings: () => Promise<unknown>
  createProviderContributions: () => readonly AgentProviderContribution[]

  listInstalledProviders: (input: {
    executablePathOverrideByProvider?: Partial<Record<AgentProviderId, string>> | null
  }) => Promise<ListInstalledAgentProvidersResult>
  installProvider: (provider: AgentProviderId) => Promise<InstallAgentProviderResult>
  listModels: (input: {
    provider: AgentProviderId
    executablePathOverride?: string | null
  }) => Promise<ListAgentModelsResult>
  listSessions: (input: ListAgentSessionsInput) => Promise<ListAgentSessionsResult>

  locateResumeSessionId: (input: AgentSessionLookup) => Promise<string | null>
  resolveSessionFilePath: (
    input: AgentSessionLookup & { sessionId: string },
  ) => Promise<string | null>
  readLastAssistantMessageFromOpenCodeSession: (
    sessionId: string,
    cwd: string,
  ) => Promise<string | null>
  readLastAssistantMessageFromSessionFile: (
    provider: AgentProviderId,
    filePath: string,
  ) => Promise<string | null>
  ensureOpenCodeEmbeddedTuiConfigPath: () => Promise<string>

  getCommandExecutionEnvironment: (overrides?: NodeJS.ProcessEnv) => Promise<NodeJS.ProcessEnv>
  resolveCliInvocation: (invocation: AgentCommandInvocation) => Promise<AgentCommandInvocation>
  resolveLaunchSpawn: (request: AgentLaunchSpawnRequest) => Promise<AgentLaunchSpawn>
  getPublicSpawnCommand: (
    spawn: AgentCommandInvocation & { publicCommand?: AgentCommandInvocation },
  ) => AgentCommandInvocation

  /** Releases the caches the services keep between calls. */
  dispose: () => void
}
