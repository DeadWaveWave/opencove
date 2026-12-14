import { resolveSelectors } from '../core/selectors'
import { errorCandidates, errorRetryable } from '../core/errorPresentation'
import { presentReadAttention } from './agentReadAttention'
import { replayScreen } from '../core/screenReplay'
import { readAgentFinalMessage, type HookFinalMessage } from '../core/agentFinalMessage'
import { defineCommand, type CommandContext } from '../core/command'
import { presentAgentTurnError } from '../core/agentTurnError'
import { agentFinalMessageOperation } from '../../../shared/contracts/controlSurface/operations/domains/agent'
import { CliError, usage, validationError } from '../core/errors'
import { stringOption } from './nodes'
import { declaredOutput } from './declaredOutput'
import { renderText } from '../core/outputForms'
import type {
  GetNodeSessionResult,
  GetSessionFinalMessageResult,
  GetSessionPresentationSnapshotResult,
} from '../../../shared/contracts/dto/controlSurface'

/** -o text: the reply as the JSON carries it, or the screen lines in screen mode. */
function replyText(value: unknown) {
  const read = value as ScreenResult | HookFinalMessage | GetSessionFinalMessageResult
  return 'lines' in read ? read.lines : (read.message ?? '')
}
const messageOutput = {
  ...declaredOutput(
    [
      'nodeId',
      'sessionId',
      'turnId',
      'promptId',
      'deliveryIds',
      'promptIds',
      'outcome',
      'persisted',
      'memoryOnlyReason',
      'nodeClosed',
      'message',
      'messageKind',
      'truncated',
      'source',
      'provider',
      'startedAt',
      'cwd',
      'resumeSessionId',
      'resumable',
    ],
    { nodeId: 'node-123' },
  ),
  text: replyText,
}
const screenOutput = {
  ...declaredOutput(['nodeId', 'sessionId', 'lines'], {
    nodeId: 'node-123',
    sessionId: 's',
    lines: ['Ready'],
  }),
  text: replyText,
}
interface ScreenResult {
  nodeId: string
  sessionId: string
  lines: string[]
}

async function readScreen(ctx: CommandContext): Promise<ScreenResult> {
  const nodeId = String(ctx.options.node)
  const session = (await ctx.invoke('session.get', { nodeId })) as GetNodeSessionResult
  const snapshot = (await ctx.invoke('session.presentationSnapshot', {
    sessionId: session.sessionId,
  })) as GetSessionPresentationSnapshotResult
  const lines = replayScreen(snapshot, ctx.options.scrollback ? 5000 : 0)
  return {
    nodeId,
    sessionId: snapshot.sessionId,
    lines: lines.slice(-Number(ctx.options.lines ?? (ctx.options.scrollback ? 200 : 40))),
  }
}

export const agentReadCommand = defineCommand({
  path: ['agent', 'read'],
  connect: true,
  operation: 'agent.finalMessage',
  summary: "Read an agent's reply, or its terminal screen",
  description: [
    'Prints the latest ended reply as text; -o json adds outcome and durability. --turn reads exactly that turn and never falls back. Never resend because a read fails. A closed window’s replies stay readable by full node ID for 30 days (nodeClosed: true).',
    'Several --node: a JSON array in input order, one {node, ok, …} each, failures independent. --turn requires one target; --expect-turn is unsupported. --screen and --scrollback strip ANSI and never send input.',
    'Exit codes: 0 readable; else the first failing target’s (1 unavailable). Details: opencove skill read.',
  ].join('\n\n'),
  options: {
    node: {
      ...stringOption('Target node; repeat for up to 10', true),
      multiple: true,
      acceptClosedNodeIds: true,
    },
    last: {
      type: 'boolean',
      conflicts: ['screen', 'scrollback'],
      description: 'The latest ended turn (default)',
    },
    turn: {
      type: 'string',
      normalize: value => value.trim(),
      valueName: 'turnId',
      conflicts: ['screen', 'scrollback'],
      description: 'Exactly this turn ID from agent prompt',
    },
    screen: {
      type: 'boolean',
      conflicts: ['last', 'turn', 'scrollback'],
      description: 'The visible screen as plain text (last 40 lines)',
    },
    scrollback: {
      type: 'boolean',
      conflicts: ['screen', 'last', 'turn'],
      description: 'Saved history and screen (last 200 lines)',
    },
    lines: {
      type: 'number',
      valueName: 'n',
      description: 'Last n lines, up to 5000 (with --screen or --scrollback)',
    },
  },
  resolveInExecute: true,
  // Validate each read after isolating its selector; a batch is not one Worker request.
  serverValidation: true,
  buildInput: ({ options: o }) => {
    if ([o.node].flat().length > 10) {
      usage('agent read accepts at most 10 targets.')
    }
    if ([o.node].flat().length > 1 && o.turn !== undefined) {
      usage('--turn is only available with a single target.')
    }
    if (o.lines !== undefined && !o.screen && !o.scrollback) {
      usage('--lines requires --screen or --scrollback.')
    }
    if (o.lines !== undefined && (!Number.isSafeInteger(o.lines) || Number(o.lines) <= 0)) {
      usage('--lines must be a positive whole number.')
    }
    if (o.scrollback && Number(o.lines ?? 200) > 5000) {
      usage('--scrollback --lines must be between 1 and 5000.')
    }
    const input = {
      nodeId: [o.node].flat()[0],
      ...(o.turn !== undefined ? { turnId: o.turn } : {}),
    }
    if ([o.node].flat().length === 1) {
      const validation = agentFinalMessageOperation.input.safeParse(input)
      if (!validation.success) {
        throw validationError('agent.finalMessage', validation.error.issues, 2, 'cli.usage', input)
      }
      return agentFinalMessageOperation.normalize(validation.data)
    }
    return input
  },
  render: messageOutput,
  selectRender: ({ options }) => {
    const spec = options.screen || options.scrollback ? screenOutput : messageOutput
    if ([options.node].flat().length > 1 && options.output === 'text') {
      usage('-o text reads one agent; give one --node.')
    }
    return [options.node].flat().length > 1
      ? {
          ...spec,
          text: undefined,
          list: true,
          fields: [
            'node',
            'ok',
            'error',
            'error.code',
            'error.message',
            'error.hint',
            'error.details',
            'error.retryable',
            'error.candidates',
            ...spec.fields!,
          ],
        }
      : spec
  },
  exitCode: result =>
    Array.isArray(result) ? (result.find(entry => !entry.ok)?.error.exitCode ?? 0) : 0,
  examples: [
    'opencove agent read --node Reviewer',
    'opencove agent read --node node-123 --turn turn-123 -o json',
    'opencove agent read --node Reviewer --screen',
    'opencove agent read --node Reviewer --node Lead',
  ],
  textOutput: (result, { io }) => {
    if (Array.isArray(result)) {
      return undefined
    }
    const read = result as { lines?: unknown; message?: unknown }
    if (!('lines' in read) && (read.message === null || read.message === undefined)) {
      // Printing nothing with exit 0 reads as an empty reply.
      io.stderr.write(
        'Notice: no reply text (message is null); the JSON result says why in outcome.\n',
      )
    }
    return renderText(result, messageOutput, io.stdout.isTTY === true)
  },
  async execute(ctx) {
    const targets = [ctx.options.node].flat() as string[]
    const read = async (selector: string) => {
      const target = { ...ctx, options: { ...ctx.options, node: selector } }
      await resolveSelectors(agentReadCommand, target, ctx.io, ctx.invoke)
      target.input = agentReadCommand.buildInput!(target)
      return readOne(target)
    }
    if (targets.length === 1) {
      const result = await read(targets[0])
      if ('nodeClosed' in result && result.nodeClosed) {
        ctx.io.stderr.write(
          'Notice: this window was closed; OpenCove keeps each reply for 30 days after it was recorded (at most 60).\n',
        )
      }
      return result
    }
    return Promise.all(
      targets.map(async node => {
        try {
          return { node, ok: true, ...(await read(node)) }
        } catch (cause) {
          const error =
            cause instanceof CliError
              ? cause
              : new CliError(
                  'cli.failed',
                  1,
                  cause instanceof Error ? cause.message : String(cause),
                )
          // Preserve the exit internally without adding fields to the public error shape.
          const publicError = {
            code: error.code,
            message: error.message,
            hint: error.hint,
            details: error.details,
            retryable: errorRetryable(error, true),
            candidates: errorCandidates(error),
          }
          Object.defineProperty(publicError, 'exitCode', { value: error.exitCode })
          return { node, ok: false, error: publicError }
        }
      }),
    )
  },
})

async function readOne(ctx: CommandContext) {
  try {
    return ctx.options.screen || ctx.options.scrollback
      ? await readScreen(ctx)
      : await readAgentFinalMessage(ctx)
  } catch (error) {
    if (!(error instanceof CliError)) {
      throw error
    }
    if (['session.not_found', 'node.not_found'].includes(error.code)) {
      throw new CliError(
        error.code,
        1,
        ctx.options.screen || ctx.options.scrollback
          ? 'No current terminal screen was found for this node.'
          : 'No agent conversation was found for this node.',
        'Check the selector in the node list, then start or resume its agent session before reading.',
        error.details,
        undefined,
        ['opencove node list'],
      )
    }
    throw await presentReadAttention(
      presentAgentTurnError(error, {
        nodeId: String(ctx.options.node),
        turnId: ctx.options.turn as string | undefined,
      }),
      ctx,
    )
  }
}
