import { CliError } from './errors'
import { shellWord } from './shellWord'

export interface AgentTurnErrorContext {
  nodeId?: string
  sessionId?: string
  turnId?: string
}

/** Presentation only: retain machine-readable codes/reasons and add concrete recovery commands. */
export function presentAgentTurnError(error: CliError, context: AgentTurnErrorContext): CliError {
  if (!['agent.final_message_unavailable', 'agent.wait_turn_unavailable'].includes(error.code)) {
    return error
  }
  const details =
    error.details && typeof error.details === 'object'
      ? (error.details as Record<string, unknown>)
      : {}
  const ids = Object.fromEntries(Object.entries(context).filter(([, value]) => value !== undefined))
  const merged = { ...details, ...ids }
  const nodeId = typeof merged.nodeId === 'string' ? merged.nodeId : undefined
  const sessionId = typeof merged.sessionId === 'string' ? merged.sessionId : undefined
  const turnId = typeof merged.turnId === 'string' ? merged.turnId : undefined
  const node = nodeId ? shellWord(nodeId) : '<selector>'
  const turn = turnId ? shellWord(turnId) : '<turnId>'
  const get = `opencove agent get --node ${node}`
  const screen = `opencove agent read --node ${node} --screen`
  const transcript = sessionId
    ? `opencove session final --session ${shellWord(sessionId)}`
    : undefined
  const commands = (...lines: (string | undefined)[]) =>
    `Run:\n${lines
      .filter(line => line !== undefined)
      .map(line => `  ${line}`)
      .join('\n')}`
  const inspectOutput = commands(screen, transcript)
  const label = turnId ? `Turn ${turnId}` : 'The selected turn'
  let message: string, hint: string
  switch (details.reason) {
    case 'turn_not_ended':
      message = `${label} is still running.`
      hint = commands(`opencove agent wait --node ${node} --turn ${turn}`)
      break
    case 'turn_not_found':
      if (details.nodeClosed === true) {
        message = `${label} is not among the replies OpenCove kept for this closed window.`
        hint = `Read the newest reply it kept:\n${commands(`opencove agent read --node ${node}`)}`
        break
      }
      message = `${label} is not in retained OpenCove history; it may have expired, been evicted, belonged to another node, or never been archived.`
      hint = commands(get)
      break
    case 'archive_unavailable':
      message = `${label} cannot be checked because the turn archive is unavailable.`
      hint = `Inspect the Worker diagnostics and current agent; do not resend a prompt to recover history.\n${commands(get, screen)}`
      break
    case 'provider_sent_no_message':
      message = `${label} ended, but the provider sent no final message.`
      hint = `Inspect the terminal or provider transcript.\n${sessionId ? inspectOutput : commands(get, screen)}${sessionId ? '' : '\nUse the sessionId from agent get to inspect the saved transcript.'}`
      break
    case 'no_ended_turn':
      message = 'This agent session has no retained ended turn.'
      hint = `Inspect the current agent and available output.\n${commands(get, screen, transcript)}`
      break
    case 'remote_history_unavailable':
      message = `${label} cannot be read here: OpenCove keeps no turn history for agents that run on another Worker.`
      hint = `Agent collaboration supports agents on this Worker only. agent wait --turn can still confirm that the latest turn ended. Read the agent's latest reply without --turn; agent read labels it as a transcript reply:\n${commands(`opencove agent read --node ${node}`, get, screen, transcript)}`
      break
    default:
      return error
  }
  return new CliError(error.code, error.exitCode, message, hint, merged, error.debugMessage)
}
