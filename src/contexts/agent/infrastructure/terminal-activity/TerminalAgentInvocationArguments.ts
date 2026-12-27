import type { AgentLaunchMode, TerminalAgentShimProvider } from '../../../../shared/contracts/dto'
import { resolveCodexInvocationArguments } from '../cli/CodexInvocationArguments'
import { resolveAntigravityInvocationArguments } from '../providers/antigravity/AntigravityInvocationArguments'

export interface TerminalAgentInvocationIntent {
  readonly launchMode: AgentLaunchMode
  readonly expectedResumeSessionId: string | null
}

const INVOCATION_ARGUMENT_READERS: Readonly<
  Record<TerminalAgentShimProvider, (args: readonly string[]) => TerminalAgentInvocationIntent>
> = {
  codex: args => {
    const resolved = resolveCodexInvocationArguments(args, '.')
    return {
      launchMode: resolved.discoverNewSession ? 'new' : 'resume',
      expectedResumeSessionId: resolved.resumeSessionId,
    }
  },
  'claude-code': args => resolveResumeFlagArguments(args, true),
  pi: args => resolveResumeFlagArguments(args, false),
  // Only the launch mode is read: neither reports a session through the shim, so no id is expected.
  opencode: args => resolveSessionFlagArguments(args, ['--session', '-s', '--continue', '-c']),
  kimi: args =>
    resolveSessionFlagArguments(args, ['--session', '-S', '--resume', '-r', '--continue', '-c']),
  antigravity: args => {
    const resolved = resolveAntigravityInvocationArguments(args)
    return resolved.kind === 'interactive'
      ? {
          launchMode: resolved.launchMode,
          expectedResumeSessionId: resolved.expectedResumeSessionId,
        }
      : { launchMode: 'new', expectedResumeSessionId: null }
  },
}

export function resolveTerminalAgentInvocationArguments(
  provider: TerminalAgentShimProvider,
  args: readonly string[],
): TerminalAgentInvocationIntent {
  return INVOCATION_ARGUMENT_READERS[provider](args)
}

function resolveResumeFlagArguments(
  args: readonly string[],
  trustsResumeId: boolean,
): TerminalAgentInvocationIntent {
  const flags = args.slice(0, args.indexOf('--') < 0 ? args.length : args.indexOf('--'))
  const resumeIndex = flags.findIndex(argument => argument === '--resume' || argument === '-r')
  const inline = flags.find(argument => argument.startsWith('--resume='))
  const id = resumeIndex >= 0 ? flags[resumeIndex + 1] : inline?.slice('--resume='.length)
  return {
    launchMode:
      resumeIndex >= 0 || inline || flags.includes('--continue') || flags.includes('-c')
        ? 'resume'
        : 'new',
    expectedResumeSessionId: trustsResumeId && id && !id.startsWith('-') ? id.trim() || null : null,
  }
}

function resolveSessionFlagArguments(
  args: readonly string[],
  resumeFlags: readonly string[],
): TerminalAgentInvocationIntent {
  const end = args.indexOf('--')
  const flags = end < 0 ? args : args.slice(0, end)
  const resumes = flags.some(argument =>
    resumeFlags.some(flag => argument === flag || argument.startsWith(`${flag}=`)),
  )
  return { launchMode: resumes ? 'resume' : 'new', expectedResumeSessionId: null }
}
