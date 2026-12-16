import { isAgentProviderId, type AgentProviderId } from './dto/agent'
import { CLAUDE_ROOT_COMMANDS } from '../utils/claudeRootCommands.generated'

// Static, process-independent facts about each agent provider. This is pure data so it is safe to
// import from every process, renderer included. Behaviour that needs Node.js lives in the provider's
// `AgentProviderContribution`. Code must read a field from here instead of comparing provider ids;
// a provider without an entry is a compile error (see docs/architecture/ARCHITECTURE.md).

export interface AgentProviderCapabilities {
  readonly taskTitle: boolean
  readonly worktreeNameSuggestion: boolean
  /** `program-status`: the CLI reports its own run state on its PTY (OSC 7501). */
  readonly runtimeObservation: 'jsonl' | 'provider-api' | 'program-status' | 'none'
  readonly experimental: boolean
  /** The terminal reports this provider's activity through the launch shim. */
  readonly terminalActivityShim: boolean
  /**
   * A launch with an initial prompt starts as `working` before any observation arrives. `false`
   * starts as `standby` and waits for an authoritative observation instead of claiming work.
   */
  readonly promptLaunchAssumesWorking: boolean
}

export interface AgentProviderStaticDescriptor {
  /** Human-readable product name. */
  readonly label: string
  /** Lower-case prefix used in agent window titles. */
  readonly titlePrefix: string
  /** Authenticated hook protocol used to track conversation-scoped observations and input. */
  readonly conversationTracking: 'claude-hooks' | 'none'
  readonly capabilities: AgentProviderCapabilities
  readonly initialPrompt: AgentProviderInitialPromptPolicy
}

export interface AgentProviderInitialPromptPolicy {
  readonly refusedPrefixes: readonly string[]
  readonly refusedCommands: readonly string[]
  readonly grantCommandPrefixes: readonly string[]
  readonly denyGrantSkillReferences: boolean
}

export const AGENT_PROVIDER_DESCRIPTORS = {
  'claude-code': {
    label: 'Claude Code',
    titlePrefix: 'claude',
    conversationTracking: 'claude-hooks',
    initialPrompt: {
      refusedPrefixes: ['-'],
      refusedCommands: CLAUDE_ROOT_COMMANDS,
      grantCommandPrefixes: ['!', '/', '#', '&'],
      denyGrantSkillReferences: false,
    },
    capabilities: {
      taskTitle: true,
      worktreeNameSuggestion: true,
      runtimeObservation: 'jsonl',
      experimental: false,
      terminalActivityShim: true,
      promptLaunchAssumesWorking: true,
    },
  },
  codex: {
    label: 'Codex',
    titlePrefix: 'codex',
    conversationTracking: 'none',
    initialPrompt: {
      refusedPrefixes: [],
      refusedCommands: [],
      grantCommandPrefixes: ['!', '/'],
      denyGrantSkillReferences: true,
    },
    capabilities: {
      taskTitle: true,
      worktreeNameSuggestion: true,
      runtimeObservation: 'jsonl',
      experimental: false,
      terminalActivityShim: true,
      promptLaunchAssumesWorking: true,
    },
  },
  opencode: {
    label: 'OpenCode',
    titlePrefix: 'opencode',
    conversationTracking: 'none',
    initialPrompt: {
      refusedPrefixes: [],
      refusedCommands: [],
      grantCommandPrefixes: ['!', '/'],
      denyGrantSkillReferences: false,
    },
    capabilities: {
      taskTitle: false,
      worktreeNameSuggestion: false,
      runtimeObservation: 'provider-api',
      experimental: false,
      terminalActivityShim: false,
      promptLaunchAssumesWorking: true,
    },
  },
  gemini: {
    label: 'Gemini CLI',
    titlePrefix: 'gemini',
    conversationTracking: 'none',
    initialPrompt: {
      refusedPrefixes: [],
      refusedCommands: [],
      grantCommandPrefixes: ['!', '/'],
      denyGrantSkillReferences: false,
    },
    capabilities: {
      taskTitle: false,
      worktreeNameSuggestion: false,
      runtimeObservation: 'none',
      experimental: false,
      terminalActivityShim: false,
      promptLaunchAssumesWorking: true,
    },
  },
  pi: {
    label: 'Pi',
    titlePrefix: 'pi',
    conversationTracking: 'none',
    initialPrompt: {
      refusedPrefixes: ['-', '@'],
      refusedCommands: ['install', 'remove', 'uninstall', 'update', 'list', 'config'],
      grantCommandPrefixes: ['!', '/'],
      denyGrantSkillReferences: false,
    },
    capabilities: {
      taskTitle: false,
      worktreeNameSuggestion: false,
      runtimeObservation: 'jsonl',
      experimental: false,
      terminalActivityShim: true,
      promptLaunchAssumesWorking: false,
    },
  },
  kimi: {
    label: 'Kimi Code',
    titlePrefix: 'kimi',
    conversationTracking: 'none',
    initialPrompt: {
      refusedPrefixes: [],
      refusedCommands: [],
      grantCommandPrefixes: ['/'],
      denyGrantSkillReferences: false,
    },
    capabilities: {
      taskTitle: false,
      worktreeNameSuggestion: false,
      runtimeObservation: 'jsonl',
      experimental: false,
      terminalActivityShim: false,
      promptLaunchAssumesWorking: false,
    },
  },
  antigravity: {
    label: 'Antigravity CLI',
    titlePrefix: 'agy',
    conversationTracking: 'none',
    initialPrompt: {
      refusedPrefixes: [],
      refusedCommands: [],
      grantCommandPrefixes: ['/', '!'],
      denyGrantSkillReferences: false,
    },
    capabilities: {
      taskTitle: false,
      worktreeNameSuggestion: false,
      runtimeObservation: 'program-status',
      experimental: true,
      terminalActivityShim: false,
      promptLaunchAssumesWorking: false,
    },
  },
} as const satisfies Readonly<Record<AgentProviderId, AgentProviderStaticDescriptor>>

/** This protocol owns transcript correlation, observation captures and delivery input provenance. */
export function tracksClaudeConversations(provider: AgentProviderId | null | undefined): boolean {
  return (
    isAgentProviderId(provider) &&
    AGENT_PROVIDER_DESCRIPTORS[provider].conversationTracking === 'claude-hooks'
  )
}

/** Providers whose terminal activity is reported through the launch shim, derived from the table. */
export type TerminalAgentShimProvider = {
  [Id in AgentProviderId]: (typeof AGENT_PROVIDER_DESCRIPTORS)[Id]['capabilities']['terminalActivityShim'] extends true
    ? Id
    : never
}[AgentProviderId]

export function isTerminalAgentShimProvider(value: unknown): value is TerminalAgentShimProvider {
  return (
    isAgentProviderId(value) && AGENT_PROVIDER_DESCRIPTORS[value].capabilities.terminalActivityShim
  )
}
