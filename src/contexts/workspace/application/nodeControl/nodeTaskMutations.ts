import { isSelfOrRecordedDescendant } from '../nodeLineage/nodeDescendants'
import {
  grantTargetRefusal,
  taskHolderRefusalKind,
} from '../../../../shared/errors/grantTargetRefusal'
import type {
  ClaimTaskInput,
  ReleaseTaskInput,
  TaskMutationResult,
} from '../../../../shared/contracts/dto/taskMutation'
import { createAppError } from '../../../../shared/errors/appError'
import { findNodeForNodeControl, toCanvasNodeDetail } from './nodeDtos'
import {
  replaceNodeControlWorkspace,
  type NodeControlAppStateStore,
  type NodeControlWorkspace,
  type NodeControlNode,
} from './nodeControlState'
import {
  assertMutationProject,
  commitNodeMutation,
  nodePayload,
  type NodeMutationAuthority,
} from './nodeMutationCommit'

type Options = {
  store: NodeControlAppStateStore
  authority?: NodeMutationAuthority
  assertActive?: () => void
  now: Date
}

function holderOf(workspace: NodeControlWorkspace, task: NodeControlNode) {
  return workspace.nodes.find(n => {
    if (n.kind !== 'agent') {
      return false
    }
    return n.id === nodePayload(task.task).linkedAgentNodeId
  })
}
function holderDetails(holder: NodeControlNode | undefined) {
  return holder ? { nodeId: holder.id, title: holder.title } : null
}
const KIND_ARTICLE: Record<string, string> = { agent: 'an agent', website: 'a website' }
const withArticle = (kind: string) => KIND_ARTICLE[kind] ?? `a ${kind}`

/** The chosen holder is another kind of node: name it and its kind (the CLI's wrong-kind answer). */
function notAnAgent(node: NodeControlNode, projectId: string) {
  const title = node.title || node.id
  return createAppError('node.unsupported_operation', {
    debugMessage: `${JSON.stringify(title)} is ${withArticle(node.kind)}, not an agent. Nothing was changed.`,
    details: {
      reason: 'not_an_agent',
      node: { id: node.id, title: node.title, kind: node.kind },
      projectId,
    },
  })
}

type Placed = { node: NodeControlNode; spaceId: string | null }

function spaceOf(workspace: NodeControlWorkspace, id: string | null) {
  const space = id ? workspace.spaces.find(candidate => candidate.id === id) : undefined
  return space ? { id: space.id, name: space.name } : null
}

/** `Task "X" is in Space "A"; agent "Y" is on the root canvas` */
function whereBoth(workspace: NodeControlWorkspace, task: Placed, agent: Placed): string {
  const where = (placed: Placed) => {
    const space = spaceOf(workspace, placed.spaceId)
    return space ? `in Space ${JSON.stringify(space.name)}` : 'on the root canvas'
  }
  return `Task ${JSON.stringify(task.node.title)} is ${where(task)}; agent ${JSON.stringify(agent.node.title)} is ${where(agent)}`
}

/**
 * An agent claims tasks in its own Space. The refusal names both Spaces and sends facts only; the
 * CLI, which knows the caller's words, builds the commands that make the claim possible.
 */
function differentSpace(workspace: NodeControlWorkspace, task: Placed, agent: Placed) {
  const fact = (placed: Placed) => ({
    id: placed.node.id,
    title: placed.node.title,
    space: spaceOf(workspace, placed.spaceId),
  })
  return createAppError('common.invalid_input', {
    debugMessage: `${whereBoth(workspace, task, agent)}. An agent claims tasks in its own Space. Moving the task changes the person's canvas. Nothing was changed.`,
    details: { reason: 'different_space', task: fact(task), agent: fact(agent) },
  })
}

/** The Space mismatch a claim would also meet, as one sentence; null when there is none. */
function crossSpaceFact(
  state: Parameters<typeof findNodeForNodeControl>[0],
  task: ReturnType<typeof taskTarget>,
  agentId: string | null | undefined,
): string | null {
  const agent = agentId ? findNodeForNodeControl(state, agentId) : null
  if (
    !agent ||
    agent.node.kind !== 'agent' ||
    agent.workspace.id !== task.workspace.id ||
    agent.spaceId === task.spaceId
  ) {
    return null
  }
  return `${whereBoth(task.workspace, task, agent)}, and an agent claims tasks in its own Space.`
}

const statusOf = (payload: Record<string, unknown>) =>
  typeof payload.status === 'string' ? payload.status : null

function taskTarget(state: Parameters<typeof findNodeForNodeControl>[0], id: string) {
  const target = findNodeForNodeControl(state, id)
  if (!target) {
    throw createAppError('node.not_found')
  }
  if (target.node.kind !== 'task') {
    throw createAppError('common.invalid_input', { debugMessage: 'Choose a task node.' })
  }
  return target
}

export async function claimTask(
  options: Options & { input: ClaimTaskInput },
): Promise<TaskMutationResult> {
  const timestamp = options.now.toISOString()
  return commitNodeMutation({
    ...options,
    plan: async state => {
      const target = taskTarget(state.workspaces, options.input.taskNodeId)
      assertMutationProject(target.workspace.id, options.authority, 'task.claim')
      const agentId = options.input.agentNodeId ?? options.authority?.nodeId
      // The Operator level acts for any agent, as a person does; every other rule still applies.
      if (
        options.authority &&
        !(options.authority.anyProject && options.authority.nodeId) &&
        (!agentId ||
          !options.authority.nodeId ||
          !(await isSelfOrRecordedDescendant(
            options.store.nodeLineage,
            options.authority.nodeId,
            agentId,
          )))
      ) {
        // When the agent is also in another Space, the refusal states that too (no command).
        throw grantTargetRefusal(
          taskHolderRefusalKind('claim', options.authority.hostsAgent),
          'task.claim',
          {},
          crossSpaceFact(state.workspaces, target, agentId) ?? undefined,
        )
      }
      if (!agentId) {
        throw createAppError('common.invalid_input', {
          debugMessage: 'Select an agent with --agent.',
        })
      }
      const agent = findNodeForNodeControl(state.workspaces, agentId)
      if (!agent) {
        throw createAppError('node.not_found')
      }
      assertMutationProject(agent.workspace.id, options.authority, 'task.claim')
      if (agent.node.kind !== 'agent') {
        throw notAnAgent(agent.node, agent.workspace.id)
      }
      if (agent.workspace.id !== target.workspace.id) {
        throw createAppError('common.invalid_input', {
          debugMessage: 'Choose an agent in the task’s project.',
        })
      }
      if (agent.spaceId !== target.spaceId) {
        throw differentSpace(target.workspace, target, agent)
      }
      const holder = holderOf(target.workspace, target.node)
      if (holder && holder.id !== agentId) {
        throw createAppError('task.already_claimed', {
          details: { taskNodeId: target.node.id, holder: holderDetails(holder) },
        })
      }
      const newLink = holder?.id !== agentId
      if (
        newLink &&
        state.workspaces.some(w =>
          w.nodes.some(n => {
            if (n.kind !== 'task') {
              return false
            }
            return n.id !== target.node.id && nodePayload(n.task).linkedAgentNodeId === agentId
          }),
        )
      ) {
        throw createAppError('common.invalid_input', {
          debugMessage:
            'This agent already holds another task. Release it before claiming this task.',
        })
      }
      const task = nodePayload(target.node.task)
      const reciprocal = nodePayload(agent.node.agent)
      const changed = newLink || task.status !== 'doing' || reciprocal.taskId !== target.node.id
      const nextTask = changed
        ? {
            ...target.node,
            task: {
              ...task,
              status: 'doing',
              linkedAgentNodeId: agentId,
              updatedAt: timestamp,
              ...(newLink ? { lastRunAt: timestamp } : {}),
            },
          }
        : target.node
      const workspace = {
        ...target.workspace,
        nodes: target.workspace.nodes.map(n =>
          n.id === nextTask.id
            ? nextTask
            : n.id === agentId
              ? { ...n, agent: { ...reciprocal, taskId: nextTask.id } }
              : n,
        ),
      }
      // Another agent is not told it holds the task: the result says so, the caller tells it.
      const forOther = agentId !== options.authority?.nodeId
      return {
        state: replaceNodeControlWorkspace(state, workspace),
        value: {
          changed,
          node: toCanvasNodeDetail({ node: nextTask, workspace, spaceId: target.spaceId }),
          status: { from: statusOf(task), to: statusOf(nodePayload(nextTask.task)) },
          ...(forOther
            ? { notified: false as const, agent: { id: agent.node.id, title: agent.node.title } }
            : {}),
        },
      }
    },
  })
}

export async function releaseTask(
  options: Options & { input: ReleaseTaskInput },
): Promise<TaskMutationResult> {
  const timestamp = options.now.toISOString()
  const status = options.input.status ?? 'todo'
  if (!['todo', 'ai_done', 'done'].includes(status)) {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Release status must be todo, ai_done or done.',
    })
  }
  return commitNodeMutation({
    ...options,
    plan: async state => {
      const target = taskTarget(state.workspaces, options.input.taskNodeId)
      assertMutationProject(target.workspace.id, options.authority, 'task.release')
      const holder = holderOf(target.workspace, target.node)
      if (
        options.authority &&
        !(options.authority.anyProject && options.authority.nodeId) &&
        (!holder ||
          !options.authority.nodeId ||
          !(await isSelfOrRecordedDescendant(
            options.store.nodeLineage,
            options.authority.nodeId,
            holder.id,
          )))
      ) {
        throw grantTargetRefusal(
          taskHolderRefusalKind('release', options.authority.hostsAgent),
          'task.release',
          {
            taskNodeId: target.node.id,
            holder: holderDetails(holder),
          },
        )
      }
      const task = nodePayload(target.node.task)
      const reciprocal = nodePayload(holder?.agent)
      const clearReciprocal = holder !== undefined && reciprocal.taskId === target.node.id
      const changed = task.linkedAgentNodeId !== null || task.status !== status || clearReciprocal
      const nextTask = changed
        ? {
            ...target.node,
            task: { ...task, status, linkedAgentNodeId: null, updatedAt: timestamp },
          }
        : target.node
      const workspace = {
        ...target.workspace,
        nodes: target.workspace.nodes.map(n =>
          n.id === nextTask.id
            ? nextTask
            : clearReciprocal && n.id === holder?.id
              ? { ...n, agent: { ...reciprocal, taskId: null } }
              : n,
        ),
      }
      return {
        state: replaceNodeControlWorkspace(state, workspace),
        value: {
          changed,
          node: toCanvasNodeDetail({ node: nextTask, workspace, spaceId: target.spaceId }),
          status: { from: statusOf(task), to: statusOf(nodePayload(nextTask.task)) },
        },
      }
    },
  })
}
