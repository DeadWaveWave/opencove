import { isAbsolute } from 'node:path'
import { terminalEnvironment } from '../../../../shared/runtime/terminalEnvironment.mjs'
import {
  createAgentHookChannel,
  type AgentHookChannel,
  type AgentHookEnvelope,
} from '../../../../shared/runtime/agentHook/agentHookChannel'

const CONVERSATION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu
const MAX_CWD_LENGTH = 4096

/**
 * What reaches /hooks/antigravity. The per-launch title relay forwards agy's session JSON
 * (`conversation_id`, snake case); the global SessionStart hook forwards the hook input
 * (`conversationId`, camel case, https://antigravity.google/docs/hooks/). Both name the
 * conversation; only SessionStart asks for the resident primer.
 */
export interface AntigravityHookEnvelope extends AgentHookEnvelope {
  state: null
  hookEventName: 'title' | 'SessionStart'
  conversationId: string | null
  cwd: string
}

export function normalizeAntigravityHookEnvelope(value: unknown): AntigravityHookEnvelope | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const record = value as Record<string, unknown>
  const sessionStart = record.hookEventName === 'SessionStart'
  const conversationId = sessionStart ? record.conversationId : record.conversation_id
  const cwd = record.cwd
  if (typeof cwd !== 'string' || cwd.length > MAX_CWD_LENGTH || !isAbsolute(cwd)) {
    return null
  }
  const validConversation =
    typeof conversationId === 'string' && CONVERSATION_ID_PATTERN.test(conversationId)
  if (!validConversation && !sessionStart) {
    // A title refresh carries nothing else: without a conversation there is nothing to report.
    return null
  }
  return {
    state: null,
    hookEventName: sessionStart ? 'SessionStart' : 'title',
    conversationId: validConversation ? conversationId.toLowerCase() : null,
    cwd,
  }
}

/**
 * Binds an agy window to its conversation and answers its SessionStart hook with the resident
 * primer. agy runs the per-launch `title` command with its session JSON whenever it refreshes the
 * window title, and the global SessionStart hook once a conversation starts; both forward the
 * conversation id here. Run state comes from OSC 7501 on the PTY instead, so this channel never
 * publishes a state, and only the first conversation of a launch binds (the generic session-start
 * identity rule). A SessionStart reply carries the primer only for a launch reserved with a
 * resident context.
 */
export function createAntigravityHookChannel(): AgentHookChannel {
  return createAgentHookChannel({
    hookPath: '/hooks/antigravity',
    source: null,
    validateEnvelope: normalizeAntigravityHookEnvelope,
    buildReservationEnv: (endpoint, token) => ({
      [terminalEnvironment.antigravityHookEndpoint]: endpoint,
      [terminalEnvironment.antigravityHookToken]: token,
    }),
    resolveSessionIdentity: envelope =>
      envelope.conversationId === null
        ? null
        : { hookEventName: 'SessionStart', providerSessionId: envelope.conversationId },
    publishManagedSessionIdentity: true,
  })
}
