import { AGENT_PROVIDER_DESCRIPTORS } from '../../../../../shared/contracts/agentProviderDescriptors'
import { assertProviderInitialPrompt } from '../../../domain/providerInitialPromptPolicy'
import type {
  AgentLaunchPlan,
  AgentProviderDetector,
  CreateAgentLaunchPlanCommand,
} from '../../../application/ports/AgentProviderContribution'
import {
  TerminalCliAgentProviderContribution,
  type TerminalCliAgentProviderOptions,
} from '../terminal-cli/TerminalCliContribution'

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

export class AntigravityAgentProviderContribution extends TerminalCliAgentProviderContribution {
  readonly descriptor = {
    displayName: AGENT_PROVIDER_DESCRIPTORS['antigravity'].label,
    documentationUrl: 'https://antigravity.google/docs/cli/reference/',
    id: 'antigravity',
    launch: antigravityLaunch,
  } as const

  constructor(options: { readonly detector?: AgentProviderDetector } = {}) {
    super(
      'antigravity',
      antigravityLaunch.executable,
      options satisfies TerminalCliAgentProviderOptions,
    )
  }

  protected override async createTerminalLaunchPlan(
    command: CreateAgentLaunchPlanCommand,
  ): Promise<AgentLaunchPlan> {
    const model = normalizeOptionalValue(command.model)
    const resumeSessionId = normalizeOptionalValue(command.resumeSessionId)
    const prompt = command.mode === 'new' ? (command.prompt?.trim() ?? '') : ''
    assertProviderInitialPrompt('antigravity', prompt)

    // Go's flag package reads `--name=value` verbatim, so no prompt or id text can become a flag
    // or a subcommand, whatever it starts with.
    const args: string[] = []
    if (model) {
      args.push(`--model=${model}`)
    }
    if (command.agentFullAccess) {
      args.push('--dangerously-skip-permissions')
    }
    if (command.mode === 'resume') {
      // `--continue` would pick the most recent conversation in the directory, which may belong to
      // another window: resume only the conversation this node is bound to.
      if (!resumeSessionId || !CONVERSATION_ID_PATTERN.test(resumeSessionId)) {
        throw new Error('antigravity resume requires an explicit conversation id')
      }
      args.push(`--conversation=${resumeSessionId}`)
    } else if (prompt.length > 0) {
      args.push(`--prompt-interactive=${prompt}`)
    }

    return {
      args,
      command: antigravityLaunch.executable,
      effectiveModel: model,
      env: { ...ANTIGRAVITY_PROGRAM_STATUS_ENVIRONMENT },
      launchMode: command.mode,
      resumeSessionId: command.mode === 'resume' ? resumeSessionId : null,
    }
  }
}

function normalizeOptionalValue(value: string | null | undefined): string | null {
  const normalized = value?.trim() ?? ''
  return normalized.length > 0 ? normalized : null
}
