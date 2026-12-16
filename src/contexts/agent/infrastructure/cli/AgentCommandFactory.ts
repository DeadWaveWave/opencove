import { assertProviderInitialPrompt } from '../../domain/providerInitialPromptPolicy'
import type { AgentLaunchMode, AgentProviderId } from '@shared/contracts/dto'
import type { CommandFileArgument } from '../../../../shared/types/commandFileArgument'

export type BuiltinAgentCommandProviderId = Exclude<AgentProviderId, 'pi' | 'kimi' | 'antigravity'>

interface OpenCodeServerBinding {
  hostname: string
  port: number
}

export interface BuildAgentLaunchCommandInput {
  provider: BuiltinAgentCommandProviderId
  mode: AgentLaunchMode
  prompt?: string
  model: string | null
  resumeSessionId: string | null
  agentFullAccess?: boolean
  opencodeServer?: OpenCodeServerBinding | null
  injectedArgs?: readonly string[]
}

export interface AgentLaunchCommand {
  command: string
  args: string[]
  fileArguments?: readonly CommandFileArgument[]
  launchMode: AgentLaunchMode
  effectiveModel: string | null
  resumeSessionId: string | null
}

export function resolveAgentCliCommand(provider: AgentProviderId): string {
  const commands: Record<AgentProviderId, string> = {
    'claude-code': 'claude',
    codex: 'codex',
    opencode: 'opencode',
    gemini: 'gemini',
    pi: 'pi',
    kimi: 'kimi',
    antigravity: 'agy',
  }
  return commands[provider]
}

function normalizeOptionalValue(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null
  }

  const normalized = value.trim()
  return normalized.length > 0 ? normalized : null
}

function normalizePrompt(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : ''
}

function appendStringOption(args: string[], option: string, value: string): void {
  if (value.startsWith('-')) {
    args.push(`${option}=${value}`)
  } else {
    args.push(option, value)
  }
}

function appendClaudeAccessArgs(args: string[], agentFullAccess: boolean): void {
  if (agentFullAccess) {
    args.push('--dangerously-skip-permissions')
    return
  }

  // Explicit, so "off" never falls back to the user's own default mode (e.g. auto mode).
  args.push('--permission-mode', 'default')
}

function appendCodexAccessArgs(args: string[], agentFullAccess: boolean): void {
  if (agentFullAccess) {
    args.push('--dangerously-bypass-approvals-and-sandbox')
    return
  }

  args.push('--sandbox', 'workspace-write', '--ask-for-approval', 'on-request')
}

export function buildAgentLaunchCommand(input: BuildAgentLaunchCommandInput): AgentLaunchCommand {
  if (input.mode === 'new') {
    assertProviderInitialPrompt(input.provider, input.prompt ?? '')
  }
  const effectiveModel = normalizeOptionalValue(input.model)
  const resumeSessionId = normalizeOptionalValue(input.resumeSessionId)
  const agentFullAccess = input.agentFullAccess ?? true

  if (input.provider === 'claude-code') {
    if (!resumeSessionId) {
      throw new Error(`claude ${input.mode} requires explicit session id`)
    }

    const args: string[] = []
    appendClaudeAccessArgs(args, agentFullAccess)

    if (effectiveModel) {
      args.push('--model', effectiveModel)
    }

    args.push(...(input.injectedArgs ?? []))

    if (input.mode === 'resume') {
      args.push('--resume', resumeSessionId)

      return {
        command: 'claude',
        args,
        launchMode: 'resume',
        effectiveModel,
        resumeSessionId,
      }
    }

    args.push('--session-id', resumeSessionId)
    const prompt = normalizePrompt(input.prompt)
    if (prompt.length > 0) {
      args.push('--')
      args.push(prompt)
    }

    return {
      command: 'claude',
      args,
      launchMode: 'new',
      effectiveModel,
      resumeSessionId,
    }
  }

  if (input.provider === 'opencode') {
    if (!input.opencodeServer) {
      throw new Error('opencode launch requires a reserved local server port')
    }

    const args = [
      '--hostname',
      input.opencodeServer.hostname,
      '--port',
      String(input.opencodeServer.port),
    ]

    if (effectiveModel) {
      appendStringOption(args, '--model', effectiveModel)
    }

    args.push(...(input.injectedArgs ?? []))

    if (input.mode === 'resume') {
      if (!resumeSessionId) {
        throw new Error('opencode resume requires explicit session id')
      }

      args.push('--session', resumeSessionId, '.')

      return {
        command: 'opencode',
        args,
        launchMode: 'resume',
        effectiveModel,
        resumeSessionId,
      }
    }

    const prompt = normalizePrompt(input.prompt)
    if (prompt.length > 0) {
      appendStringOption(args, '--prompt', prompt)
    }

    args.push('.')

    return {
      command: 'opencode',
      args,
      launchMode: 'new',
      effectiveModel,
      resumeSessionId: null,
    }
  }

  if (input.provider === 'gemini') {
    const args: string[] = []

    if (agentFullAccess) {
      args.push('--yolo')
    }

    if (effectiveModel) {
      appendStringOption(args, '--model', effectiveModel)
    }

    args.push(...(input.injectedArgs ?? []))

    if (input.mode === 'resume') {
      if (!resumeSessionId) {
        throw new Error('gemini resume requires explicit session id')
      }

      args.push('--resume', resumeSessionId)

      return {
        command: 'gemini',
        args,
        launchMode: 'resume',
        effectiveModel,
        resumeSessionId,
      }
    }

    const prompt = normalizePrompt(input.prompt)
    if (prompt.length > 0) {
      appendStringOption(args, '--prompt-interactive', prompt)
    }

    return {
      command: 'gemini',
      args,
      launchMode: 'new',
      effectiveModel,
      resumeSessionId: null,
    }
  }

  if (input.mode === 'resume') {
    if (!resumeSessionId) {
      throw new Error('codex resume requires explicit session id')
    }

    const args: string[] = []
    appendCodexAccessArgs(args, agentFullAccess)
    args.push(...(input.injectedArgs ?? []))
    args.push('resume', resumeSessionId)

    if (effectiveModel) {
      args.push('--model', effectiveModel)
    }

    return {
      command: 'codex',
      args,
      launchMode: 'resume',
      effectiveModel,
      resumeSessionId,
    }
  }

  const args: string[] = []
  appendCodexAccessArgs(args, agentFullAccess)

  if (effectiveModel) {
    args.push('--model', effectiveModel)
  }

  args.push(...(input.injectedArgs ?? []))

  const prompt = normalizePrompt(input.prompt)
  if (prompt.length > 0) {
    args.push('--')
    args.push(prompt)
  }

  return {
    command: 'codex',
    args,
    launchMode: 'new',
    effectiveModel,
    resumeSessionId: null,
  }
}
