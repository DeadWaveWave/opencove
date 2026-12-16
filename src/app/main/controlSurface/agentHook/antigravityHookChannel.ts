import { isAbsolute } from 'node:path'
import { terminalEnvironment } from '../../../../shared/runtime/terminalEnvironment.mjs'
import {
  createAgentHookChannel,
  type AgentHookChannel,
  type AgentHookEnvelope,
} from '../../../../shared/runtime/agentHook/agentHookChannel'

const CONVERSATION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu
const MAX_CWD_LENGTH = 4096

/** agy's session JSON as the title relay forwards it: the conversation and where it runs. */
export interface AntigravityTitleEnvelope extends AgentHookEnvelope {
  state: null
  hookEventName: 'SessionStart'
  conversationId: string
  cwd: string
}

export function normalizeAntigravityTitleEnvelope(value: unknown): AntigravityTitleEnvelope | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const record = value as Record<string, unknown>
  const conversationId = record.conversation_id
  const cwd = record.cwd
  if (
    typeof conversationId !== 'string' ||
    !CONVERSATION_ID_PATTERN.test(conversationId) ||
    typeof cwd !== 'string' ||
    cwd.length > MAX_CWD_LENGTH ||
    !isAbsolute(cwd)
  ) {
    return null
  }
  return {
    state: null,
    hookEventName: 'SessionStart',
    conversationId: conversationId.toLowerCase(),
    cwd,
  }
}

/**
 * Binds an agy window to its conversation. agy runs the per-launch `title` command with its session
 * JSON whenever it refreshes the window title; the relay forwards the conversation id here. Run
 * state comes from OSC 7501 on the PTY instead, so this channel never publishes a state, and only
 * the first conversation of a launch binds (the generic session-start identity rule).
 */
export function createAntigravityHookChannel(): AgentHookChannel {
  return createAgentHookChannel({
    hookPath: '/hooks/antigravity',
    source: null,
    validateEnvelope: normalizeAntigravityTitleEnvelope,
    buildReservationEnv: (endpoint, token) => ({
      [terminalEnvironment.antigravityHookEndpoint]: endpoint,
      [terminalEnvironment.antigravityHookToken]: token,
    }),
    resolveSessionIdentity: envelope => ({
      hookEventName: envelope.hookEventName,
      providerSessionId: envelope.conversationId,
    }),
    publishManagedSessionIdentity: true,
  })
}
