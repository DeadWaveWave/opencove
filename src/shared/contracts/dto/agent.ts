import type {
  ManagedClaudeLaunchIntent,
  ManagedClaudeLifecycleReceipt,
  ManagedClaudeBindingObservation,
} from '../managedClaudeLaunch'
export const AGENT_PROVIDER_IDS = [
  'claude-code',
  'codex',
  'opencode',
  'gemini',
  'pi',
  'kimi',
  'antigravity',
] as const
export type AgentProviderId = (typeof AGENT_PROVIDER_IDS)[number]

export function isAgentProviderId(value: unknown): value is AgentProviderId {
  return typeof value === 'string' && (AGENT_PROVIDER_IDS as readonly string[]).includes(value)
}

export type AgentModelCatalogSource =
  | 'claude-static'
  | 'codex-cli'
  | 'opencode-cli'
  | 'gemini-cli'
  | 'none'
export type ExecutableResolutionSource =
  | 'override'
  | 'shell_env_path'
  | 'process_path'
  | 'fallback_directory'
export type AgentSessionSummarySource =
  | 'claude-index'
  | 'claude-jsonl'
  | 'codex-file'
  | 'gemini-file'
  | 'opencode-cli'
  | 'opencode-db'
  | 'pi-file'
  | 'control-surface'
import type { AppErrorDescriptor } from './error'
import type { TerminalRuntimeKind } from './terminal'

export type AgentLaunchMode = 'new' | 'resume'

export interface ListAgentModelsInput {
  provider: AgentProviderId
  executablePathOverride?: string | null
}

export interface ListInstalledAgentProvidersInput {
  executablePathOverrideByProvider?: Partial<Record<AgentProviderId, string>> | null
}

export type AgentProviderAvailabilityStatus = 'available' | 'unavailable' | 'misconfigured'

export interface AgentProviderAvailability {
  provider: AgentProviderId
  command: string
  status: AgentProviderAvailabilityStatus
  executablePath: string | null
  source: ExecutableResolutionSource | null
  diagnostics: string[]
}

export interface ListInstalledAgentProvidersResult {
  providers: AgentProviderId[]
  availabilityByProvider: Partial<Record<AgentProviderId, AgentProviderAvailability>>
  fetchedAt: string
}

export interface InstallAgentProviderInput {
  provider: AgentProviderId
}

export interface InstallAgentProviderResult {
  provider: AgentProviderId
  packageName: string
  availability: AgentProviderAvailability
  stdout: string
  stderr: string
}

export interface AgentSessionSummary {
  sessionId: string
  provider: AgentProviderId
  cwd: string
  title: string | null
  preview?: string | null
  startedAt: string | null
  updatedAt: string | null
  source: AgentSessionSummarySource
}

export interface AgentModelOption {
  id: string
  displayName: string
  description: string
  isDefault: boolean
}

export interface ListAgentModelsResult {
  provider: AgentProviderId
  source: AgentModelCatalogSource
  fetchedAt: string
  models: AgentModelOption[]
  error: AppErrorDescriptor | null
}

export interface ListAgentSessionsInput {
  provider: AgentProviderId
  cwd: string
  limit?: number | null
}

export interface ListAgentSessionsResult {
  provider: AgentProviderId
  cwd: string
  sessions: AgentSessionSummary[]
}

export interface LaunchAgentInput {
  clientFeatures?: import('../controlSurface/clientFeatures').ControlSurfaceClientFeatures
  intent?: ManagedClaudeLaunchIntent
  canvasNodeId?: string
  workspaceId?: string
  spaceId?: string
  provider: AgentProviderId
  cwd: string
  profileId?: string | null
  prompt: string
  mode?: AgentLaunchMode
  model?: string | null
  resumeSessionId?: string | null
  env?: Record<string, string> | null
  executablePathOverride?: string | null
  agentFullAccess?: boolean
  codexReuseRunningAppServer?: boolean | null
  cols?: number
  rows?: number
}

export interface LaunchAgentResult {
  managedClaudeLifecycle?: ManagedClaudeLifecycleReceipt
  managedClaudeBinding?: ManagedClaudeBindingObservation
  sessionId: string
  provider: AgentProviderId
  profileId?: string | null
  runtimeKind?: TerminalRuntimeKind
  command: string
  args: string[]
  launchMode: AgentLaunchMode
  effectiveModel: string | null
  resumeSessionId: string | null
}

export interface ResolveAgentResumeSessionInput {
  provider: AgentProviderId
  cwd: string
  startedAt: string
}

export interface ResolveAgentResumeSessionResult {
  resumeSessionId: string | null
}

export interface ReadAgentLastMessageInput {
  /** Managed runtime identity; persisted timestamps are not reliable lookup keys after recovery. */
  sessionId?: string | null
  provider: AgentProviderId
  cwd: string
  startedAt: string
  resumeSessionId?: string | null
}

export interface ReadAgentLastMessageResult {
  message: string | null
}
