import type { AgentReloadClaimResult } from '@shared/contracts/dto/agentReload'
import type { WindowIntentOutcome } from '@shared/contracts/dto/windowIntent'
import type { TerminalNodeData } from '../types'

/** A mounted canvas that can run the header's Reload session for its own agent nodes. */
export interface AgentReloadExecutor {
  hasAgentNode: (nodeId: string) => boolean
  /** Runs Reload session and says whether the agent got a new session; null when it is not known. */
  reload: (nodeId: string) => Promise<WindowIntentOutcome | null>
}

export type AgentReloadRequestOutcome =
  | 'not_shown'
  | 'claimed_elsewhere'
  | 'reloaded'
  | 'failed'
  | 'unconfirmed'

/** How this window talks to the Worker about one request; the Worker's ops are internal. */
export interface AgentReloadChannel {
  claim: (requestId: string) => Promise<AgentReloadClaimResult>
  decline: (requestId: string) => Promise<void>
  complete: (requestId: string, claimId: string, outcome: WindowIntentOutcome) => Promise<void>
  /** The newest Worker revision this window has applied. */
  appliedRevision: () => number
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

/**
 * How long a window that shows the project waits for the revision that holds the agent (or for
 * its canvas to mount) before it decides it does not show the node. It stays inside the Worker's
 * 3 s claim window.
 */
const REVISION_WAIT_MS = 2_000
const REVISION_POLL_MS = 50

// Keyed by project: only the canvas of the project a window shows is mounted and registered.
const executors = new Map<string, Set<AgentReloadExecutor>>()

export function registerAgentReloadExecutor(
  projectId: string,
  executor: AgentReloadExecutor,
): () => void {
  const registered = executors.get(projectId) ?? new Set<AgentReloadExecutor>()
  registered.add(executor)
  executors.set(projectId, registered)
  return () => {
    registered.delete(executor)
    if (registered.size === 0 && executors.get(projectId) === registered) {
      executors.delete(projectId)
    }
  }
}

/**
 * The reload's outcome as the node shows it afterwards: the header's Reload session reports a
 * failure only on the node, never by throwing. A session that started clears `lastError`; one that
 * was refused before the old session ended sets it and leaves the status of the agent that runs on.
 * Null when a request of the reload got no answer: it is not known whether the agent restarted.
 */
export function readAgentReloadOutcome(
  node: {
    data: Pick<TerminalNodeData, 'status' | 'lastError' | 'recoveryIssue'>
  } | null,
): WindowIntentOutcome | null {
  if (!node) {
    return { ok: false, message: 'The agent window was closed before it restarted.' }
  }
  if (node.data.recoveryIssue === 'session_unconfirmed') {
    return null
  }
  const reason = node.data.lastError?.trim()
  if (reason || node.data.status === 'failed') {
    return { ok: false, message: reason || 'The agent could not restart.' }
  }
  return { ok: true }
}

function findExecutor(request: { projectId: string; nodeId: string }) {
  return [...(executors.get(request.projectId) ?? [])].find(candidate =>
    candidate.hasAgentNode(request.nodeId),
  )
}

/**
 * Finds the canvas that shows the agent. The broadcast can arrive before this window applied the
 * revision that created the agent, or before the project's canvas mounted, so a window waits
 * (bounded) until it has applied `revision` and looked once more.
 */
async function waitForExecutor(
  request: { projectId: string; nodeId: string; revision: number },
  channel: AgentReloadChannel,
): Promise<AgentReloadExecutor | undefined> {
  const now = channel.now ?? Date.now
  const sleep =
    channel.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))
  const deadline = now() + REVISION_WAIT_MS
  let lookedAfterApplied = false
  for (;;) {
    const executor = findExecutor(request)
    if (executor) {
      return executor
    }
    const applied = channel.appliedRevision() >= request.revision
    if ((applied && lookedAfterApplied) || now() >= deadline) {
      return undefined
    }
    lookedAfterApplied = applied
    // eslint-disable-next-line no-await-in-loop -- polling a bounded wait
    await sleep(REVISION_POLL_MS)
  }
}

/**
 * Handles one agent.reload_requested broadcast in this window. A window that does not show the
 * agent declines, and it never switches the user's project to show it. A window that shows it
 * runs the reload only after the Worker granted it the claim, which happens once per request,
 * then reports the reload's outcome to the Worker.
 */
export async function handleAgentReloadRequest(
  request: { requestId: string; projectId: string; nodeId: string; revision: number },
  channel: AgentReloadChannel,
): Promise<AgentReloadRequestOutcome> {
  const executor = await waitForExecutor(request, channel)
  if (!executor) {
    await channel.decline(request.requestId)
    return 'not_shown'
  }
  const claimed = await channel.claim(request.requestId)
  if (!claimed.granted || claimed.nodeId !== request.nodeId) {
    return 'claimed_elsewhere'
  }
  let outcome: WindowIntentOutcome | null
  try {
    outcome = await executor.reload(request.nodeId)
  } catch (error) {
    const message = error instanceof Error ? error.message.trim() : ''
    outcome = { ok: false, message: message || 'The agent could not restart.' }
  }
  if (!outcome) {
    // Without a completion the Worker and the CLI say themselves that the outcome is not known.
    return 'unconfirmed'
  }
  await channel.complete(request.requestId, claimed.claimId, outcome)
  return outcome.ok ? 'reloaded' : 'failed'
}
