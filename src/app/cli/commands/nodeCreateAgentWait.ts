import type { CreateNodeResult } from '../../../shared/contracts/dto/nodeControl'
import type { CommandContext } from '../core/command'
import { CliError } from '../core/errors'
import { shellWord } from '../core/shellWord'
import { identifyInitialTurn, TURN_REPORTING_PROVIDERS } from '../core/agentInitialTurn'
import { opencoveLine } from '../core/choiceCorrections'
import { setOption } from '../core/selectorMisses'
import {
  isSelectableAgentProvider,
  resolveSelectableAgentProvider,
} from '../../../shared/contracts/agentProviderSelection'
import {
  retainTurnError,
  turnContinuation,
  turnWaitProgress,
  waitAndReadTurn,
} from '../core/agentTurnComposition'

const WAIT_UNSUPPORTED =
  'Waiting for the initial prompt is supported only for Claude Code and Codex'

/** The provider a create would start: the caller's choice, else the default in Settings. */
async function providerToStart(ctx: CommandContext): Promise<string | undefined> {
  const requested = ctx.options.provider
  if (isSelectableAgentProvider(requested)) {
    return requested
  }
  try {
    const setting = (await ctx.invoke('settings.get', { key: 'defaultProvider' })) as {
      value?: unknown
    }
    return resolveSelectableAgentProvider(setting.value)
  } catch {
    // A Worker that cannot say which: the check after creation still answers.
    return undefined
  }
}

/**
 * Before anything is created: --wait is refused when the provider that would start reports no
 * turns, so the caller is never left with a running agent and a failed command.
 */
export async function assertWaitSupported(ctx: CommandContext): Promise<void> {
  const provider = await providerToStart(ctx)
  if (!provider || TURN_REPORTING_PROVIDERS.includes(provider)) {
    return
  }
  const line = withoutWait(ctx.argv ?? [])
  throw new CliError(
    'agent.wait_unsupported',
    1,
    `${WAIT_UNSUPPORTED}; ${provider} would start here. Nothing was started.`,
    'Without --wait the command returns as soon as the agent window exists.',
    { reason: 'provider_unsupported', provider },
    undefined,
    line ? [line] : undefined,
  )
}

/**
 * The caller's command without the wait and what needs it. A prompts file needs the wait too: one
 * of its entries is started with that entry's own prompt and title in the file's place, and the
 * file as a whole has no command without the wait.
 */
export function withoutWait(
  argv: readonly string[],
  entry?: { prompt: string; title?: string },
): string | undefined {
  const words = [...argv]
  if (!words.length) {
    return undefined
  }
  setOption(words, 'wait', null, true)
  setOption(words, 'read', null, true)
  setOption(words, 'timeout', null)
  const count = words.length
  setOption(words, 'prompts-file', null)
  if (words.length !== count) {
    if (!entry) {
      return undefined
    }
    const end = words.indexOf('--')
    words.splice(
      end === -1 ? words.length : end,
      0,
      '--prompt',
      entry.prompt,
      ...(entry.title ? ['--title', entry.title] : []),
    )
  }
  return opencoveLine(words)
}

/** Options have already been parsed and validated by the command framework. */
export function createdAgentWaitDeadline(ctx: Pick<CommandContext, 'io' | 'options'>): number {
  return ctx.io.now() + Number(ctx.options.timeout ?? 20000)
}

/** Creation has already succeeded. Everything here is read-only and must retain its IDs. */
export async function waitForCreatedAgent(
  ctx: CommandContext,
  created: CreateNodeResult,
  deadline: number,
) {
  const ids = {
    nodeId: created.node.id,
    sessionId: created.node.sessionId ?? null,
    turnId: undefined as string | undefined,
  }
  const recovery = () =>
    `The agent node was created. Do not repeat node create agent. ${turnContinuation({ nodeId: ids.nodeId, turnId: ids.turnId })}`
  ctx.io.stderr.write(
    `Created agent node ${ids.nodeId} (session ${ids.sessionId ?? 'unavailable'}).\n`,
  )
  try {
    if (!ids.sessionId) {
      throw new CliError('transport.invalid_response', 1, 'The created agent has no session ID.')
    }
    const provider = created.node.data.kind === 'agent' ? created.node.data.provider : null
    if (provider && !TURN_REPORTING_PROVIDERS.includes(provider)) {
      throw new CliError('agent.wait_unsupported', 1, `${WAIT_UNSUPPORTED}.`, undefined, {
        reason: 'provider_unsupported',
        provider,
      })
    }
    ids.turnId = await identifyInitialTurn(
      ctx,
      { nodeId: ids.nodeId, sessionId: ids.sessionId },
      deadline,
    )
    ctx.io.stderr.write(
      turnWaitProgress({ nodeId: ids.nodeId, turnId: ids.turnId }, ctx.io.env ?? {}),
    )
    return {
      ...created,
      ...(await waitAndReadTurn(
        ctx,
        { nodeId: ids.nodeId, sessionId: ids.sessionId, turnId: ids.turnId },
        deadline,
      )),
    }
  } catch (error) {
    if (error instanceof CliError && error.code === 'agent.wait_attention' && ids.turnId) {
      throw new CliError(
        error.code,
        error.exitCode,
        'The agent needs the user’s approval or input in OpenCove.',
        'The agent node was created. Do not repeat node create agent; resume waiting on its turn.',
        { ...(error.details as object), ...ids },
        error.debugMessage,
        [`opencove agent wait --node ${shellWord(ids.nodeId)} --turn ${shellWord(ids.turnId)}`],
      )
    }
    throw retainTurnError(error, ids, recovery())
  }
}
