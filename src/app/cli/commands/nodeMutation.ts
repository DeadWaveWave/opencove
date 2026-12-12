import type {
  CreateNodeResult,
  ManagedCanvasNodeKind,
} from '../../../shared/contracts/dto/nodeControl'
import { assertNever } from '../../../shared/utils/assertNever'
import type { CommandContext } from '../core/command'
import { CliError } from '../core/errors'
import { retainTurnError, turnContinuation } from '../core/agentTurnComposition'
import { reportNodeFrame } from './nodeFrame'
import { createdAgentWaitDeadline, waitForCreatedAgent } from './nodeCreateAgentWait'

function nodeMutationPolicy(kind: ManagedCanvasNodeKind) {
  switch (kind) {
    case 'agent':
      return { initialTurn: true, defaultCreateFrame: false }
    case 'task':
      return { initialTurn: false, defaultCreateFrame: true }
    case 'note':
    case 'terminal':
    case 'website':
    case 'document':
    case 'folder':
      return { initialTurn: false, defaultCreateFrame: false }
    default:
      return assertNever(kind)
  }
}

async function focusCreatedNode(ctx: CommandContext, value: unknown, wait: boolean) {
  const created = value as CreateNodeResult
  try {
    return {
      ...(value as object),
      focus: await ctx.invoke(
        'canvas.focus',
        {
          target: { kind: 'node', nodeId: created.node.id },
        },
        wait ? { timeoutMs: 20000 } : undefined,
      ),
      focusError: null,
    }
  } catch (error) {
    if (error instanceof CliError && error.exitCode === 1) {
      return {
        ...(value as object),
        focus: null,
        focusError: { code: error.code, debugMessage: error.message },
      }
    }
    if (wait) {
      const ids = { nodeId: created.node.id, sessionId: created.node.sessionId ?? null }
      throw retainTurnError(
        error,
        ids,
        `The agent node was created. Do not repeat node create agent. ${turnContinuation({ nodeId: ids.nodeId })}`,
      )
    }
    throw error
  }
}

/** Preserve creation/placement/focus behavior before starting the optional read-only observer. */
export async function applyNodeMutation(
  ctx: CommandContext,
  kind: ManagedCanvasNodeKind,
  create: boolean,
  onDispatch?: () => void,
) {
  const policy = nodeMutationPolicy(kind)
  const wait = Boolean(create && policy.initialTurn && ctx.options.wait)
  const result = await ctx.invoke(create ? 'node.create' : 'node.update', ctx.input, {
    ...(wait ? { timeoutMs: 20000 } : {}),
    onDispatch,
  })
  // A create is a write like any other: its result says so (the Worker reports only the node).
  let value = reportNodeFrame(
    create ? { changed: true, ...(result as object) } : result,
    ctx,
    kind,
    create && policy.defaultCreateFrame,
  )
  if (create && ctx.options.focus) {
    value = await focusCreatedNode(ctx, value, wait)
  }
  return value
}

export async function mutateNode(
  ctx: CommandContext,
  kind: ManagedCanvasNodeKind,
  create: boolean,
) {
  const value = await applyNodeMutation(ctx, kind, create)
  return create && nodeMutationPolicy(kind).initialTurn && ctx.options.wait
    ? waitForCreatedAgent(ctx, value as CreateNodeResult, createdAgentWaitDeadline(ctx))
    : value
}
