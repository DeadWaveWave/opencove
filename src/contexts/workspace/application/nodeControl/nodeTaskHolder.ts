import { createAppError } from '../../../../shared/errors/appError'
import {
  grantTargetRefusal,
  taskHolderRefusalKind,
} from '../../../../shared/errors/grantTargetRefusal'
import { isSelfOrRecordedDescendant } from '../nodeLineage/nodeDescendants'
import type {
  NodeControlAppStateStore,
  NodeControlNode,
  NodeControlWorkspace,
} from './nodeControlState'
import { nodePayload, type NodeMutationAuthority } from './nodeMutationCommit'

/** The agent window that holds a task; a link to a window that is gone or no agent holds nothing. */
export function holderOf(
  workspace: NodeControlWorkspace,
  task: NodeControlNode,
): NodeControlNode | undefined {
  const linked = nodePayload(task.task).linkedAgentNodeId
  const window = workspace.nodes.find(node => node.id === linked)
  if (window?.kind !== 'agent') {
    return undefined
  }
  return window
}

export function holderDetails(holder: NodeControlNode | undefined) {
  return holder ? { nodeId: holder.id, title: holder.title } : null
}

/** A person acts for every agent, an agent for itself and those it started, directly or not. */
export async function actsForAgent(
  store: NodeControlAppStateStore,
  authority: NodeMutationAuthority | undefined,
  agentId: string | null | undefined,
): Promise<boolean> {
  if (!authority) {
    return true
  }
  return Boolean(
    agentId &&
    authority.nodeId &&
    (await isSelfOrRecordedDescendant(store.nodeLineage, authority.nodeId, agentId)),
  )
}

/**
 * Who may end the hold of `holder` on a task, by its status or by a release: whoever acts for that
 * agent, and the person from their own shell on the canvas, which is a grant too.
 */
export async function mayEndHold(
  store: NodeControlAppStateStore,
  authority: NodeMutationAuthority | undefined,
  holder: NodeControlNode | undefined,
): Promise<boolean> {
  return authority?.personShell === true || (await actsForAgent(store, authority, holder?.id))
}

export function isOperatorAgent(authority: NodeMutationAuthority | undefined): boolean {
  return Boolean(authority?.anyProject && authority.nodeId)
}

/**
 * An agent that is not the holder's own would end work the holder still does. Below Operator that
 * is a permission it does not have. An Operator may do it, as a step of its own: it is stopped here
 * and told that step, so that a task marked by mistake stays with its agent.
 */
function heldByAnother(
  task: NodeControlNode,
  holder: NodeControlNode,
  status: string,
  authority: NodeMutationAuthority | undefined,
) {
  const details = { taskNodeId: task.id, holder: holderDetails(holder) }
  const named = `agent ${JSON.stringify(holder.title || holder.id)} (${holder.id})`
  if (!isOperatorAgent(authority)) {
    return grantTargetRefusal(
      taskHolderRefusalKind('finish', authority?.hostsAgent),
      'node.update',
      details,
      `It is held by ${named}.`,
    )
  }
  const message = `${JSON.stringify(task.title || task.id)} is in "doing" and held by ${named}. Only the holder, an agent that started it, or a person takes it out of "doing"; to do it in their place, release the task. Nothing was changed.`
  return createAppError('task.already_claimed', {
    debugMessage: message,
    details: {
      ...details,
      message,
      next: [`opencove task release --task ${task.id} --status ${status}`],
    },
  })
}

/**
 * What a status written to a task by an operation does to its holder. Another agent does not take
 * a held task out of "doing"; a person does, from their own shell on the canvas too. "done" ends
 * the link, on both sides and in the same write, because a finished task has no holder; every other
 * status keeps it ("ai_done": the review may come back to the agent). A person's status steps in
 * the app write their own state and keep the link, which Run uses to find the window again.
 *
 * Decided on the snapshot the write is planned on, so a claim that commits first is seen.
 * Returns the nodes to write, or null when the update writes no task status.
 */
export async function settleTaskHolder(options: {
  store: NodeControlAppStateStore
  authority?: NodeMutationAuthority
  workspace: NodeControlWorkspace
  before: NodeControlNode
  after: NodeControlNode
  status: unknown
}): Promise<[NodeControlNode, ...NodeControlNode[]] | null> {
  const { workspace, before, after, authority } = options
  if (before.kind !== 'task' || typeof options.status !== 'string') {
    return null
  }
  const from = nodePayload(before.task).status
  const task = nodePayload(after.task)
  const holder = holderOf(workspace, before)
  if (
    holder &&
    from === 'doing' &&
    task.status !== 'doing' &&
    !(await mayEndHold(options.store, authority, holder))
  ) {
    throw heldByAnother(before, holder, String(task.status), authority)
  }
  if (task.status !== 'done') {
    return [after]
  }
  const released = { ...after, task: { ...task, linkedAgentNodeId: null } }
  const reciprocal = nodePayload(holder?.agent)
  return holder && reciprocal.taskId === before.id
    ? [released, { ...holder, agent: { ...reciprocal, taskId: null } }]
    : [released]
}
