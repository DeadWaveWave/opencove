import { AGENT_PROVIDER_DESCRIPTORS } from '@shared/contracts/agentProviderDescriptors'
import type { AgentPromptErrorDetails } from '@shared/contracts/dto/error'
import { OpenCoveAppError } from '@shared/errors/appError'
import { canObserveAgentRunState } from '@contexts/workspace/domain/workspaceNodeRuntimeStatus'
import type { TerminalNodeData } from '../../../types'

/** Why a message did not arrive, or may not have; each has its own words. */
export type ReplyFailure =
  | 'waiting'
  | 'busy'
  | 'notReady'
  | 'notRunning'
  | 'unsupported'
  | 'noAnswer'
  | 'pasted'
  | 'unconfirmed'
  | 'lost'
  | 'invalid'
  | 'other'

export type ReplyDelivery =
  | { status: 'sending' }
  | { status: 'delivered' }
  | { status: 'failed'; failure: ReplyFailure }

export interface ReplyState {
  text: string
  /** By window; empty until something was sent. */
  deliveries: Readonly<Record<string, ReplyDelivery>>
}

export type ReplyEvent =
  | { type: 'edit'; text: string }
  | { type: 'send'; nodeIds: readonly string[] }
  | { type: 'settle'; nodeId: string; delivery: ReplyDelivery }

export const EMPTY_REPLY: ReplyState = { text: '', deliveries: {} }

/** The limit of `agent.prompt`. */
const MAX_MESSAGE_BYTES = 32_768

/**
 * One message and who has it. The text stays until everyone it was sent to has it, so a refusal
 * never costs what you typed; only you send again, and never to an agent that has it already.
 */
export function advanceReply(state: ReplyState, event: ReplyEvent): ReplyState {
  switch (event.type) {
    case 'edit':
      // After everyone has it, or an emptied field, the next words are a new message.
      return {
        text: event.text,
        deliveries: event.text === '' || isReplyDelivered(state) ? {} : state.deliveries,
      }
    case 'send': {
      const sending = Object.fromEntries(
        event.nodeIds.map(nodeId => [nodeId, { status: 'sending' } as const]),
      )
      return { ...state, deliveries: { ...state.deliveries, ...sending } }
    }
    case 'settle': {
      const deliveries = { ...state.deliveries, [event.nodeId]: event.delivery }
      const next = { ...state, deliveries }
      return isReplyDelivered(next) ? { text: '', deliveries } : next
    }
  }
}

/** Who gets the message on Enter: nobody while one is on its way, never the same agent twice. */
export function selectReplyRecipients(
  state: ReplyState,
  candidates: readonly { nodeId: string; canReceive: boolean }[],
): string[] {
  if (state.text.trim() === '' || isReplySending(state)) {
    return []
  }
  return candidates
    .filter(
      ({ nodeId, canReceive }) => canReceive && state.deliveries[nodeId]?.status !== 'delivered',
    )
    .map(({ nodeId }) => nodeId)
}

/** Everyone it was sent to has it. */
export function isReplyDelivered({ deliveries }: ReplyState): boolean {
  const all = Object.values(deliveries)
  return all.length > 0 && all.every(item => item.status === 'delivered')
}

export function isReplySending(state: ReplyState): boolean {
  return Object.values(state.deliveries).some(item => item.status === 'sending')
}

export function isReplyTooLong(text: string): boolean {
  return new TextEncoder().encode(text).length > MAX_MESSAGE_BYTES
}

export function resolveReplyFailure(error: unknown): ReplyFailure {
  // Not the Worker's own answer: that one never came, which says nothing about the message.
  if (!(error instanceof OpenCoveAppError)) {
    return 'lost'
  }
  const details = error.details as Partial<AgentPromptErrorDetails> | undefined
  // Whatever stopped it, a message that was entered may have arrived: never say it did not.
  if (details?.submitDispatchAttempted) {
    return 'unconfirmed'
  }
  if (details?.pasteDispatchAttempted) {
    return 'pasted'
  }
  switch (error.code) {
    case 'agent.blocked':
      return 'waiting'
    case 'agent.busy':
    case 'agent.delivery_unsettled':
      return 'busy'
    case 'agent.state_unknown':
      return 'notReady'
    case 'agent.not_running':
      return 'notRunning'
    case 'agent.prompt_unsupported':
      return 'unsupported'
    case 'agent.prompt_timeout':
      return 'noAnswer'
    case 'common.invalid_input':
      return 'invalid'
    default:
      return 'other'
  }
}

/**
 * Whether a message can reach this window without opening it. Only an agent OpenCove launched
 * whose hooks report its turns takes one: without them nobody could tell that it arrived.
 */
export function canReplyInPlace(data: TerminalNodeData): boolean {
  const observation = data.agentRuntimeObservation
  return (
    data.agent !== null &&
    data.sessionId !== '' &&
    canObserveAgentRunState(data) &&
    AGENT_PROVIDER_DESCRIPTORS[data.agent.provider].capabilities.promptDelivery &&
    observation !== null &&
    observation !== undefined &&
    !observation.degraded &&
    observation.source !== 'session_file'
  )
}
