import type { ControlSurface } from './controlSurface'
import type { ControlSurfaceContext } from './types'
import { createAppError } from '../../../shared/errors/appError'
import { grantTargetIds, grantWriteTargets } from './http/sessionGrantTargets'
import {
  grantTargetRefusal,
  otherProjectRefusalKind,
  type EndSessionRule,
} from '../../../shared/errors/grantTargetRefusal'
import {
  isSelfOrRecordedDescendant,
  ownsNodeSession,
  sessionMayBeLive,
  type NodeControlAppStateStore,
} from '../../../contexts/workspace/application'

type NodeControlAppState = NonNullable<
  Awaited<ReturnType<NodeControlAppStateStore['readAppState']>>
>
type NodeControlNode = NodeControlAppState['workspaces'][number]['nodes'][number]

type GuardStore = Pick<
  NodeControlAppStateStore,
  'readAppState' | 'nodeLineage' | 'observeTerminalRun'
>
const stores = new WeakMap<ControlSurface, () => Promise<GuardStore>>()

/** Give the surface the state the collaborator target rules read (installed with the handlers). */
export function installGrantTargetGuard(
  surface: ControlSurface,
  store: () => Promise<GuardStore>,
): void {
  stores.set(surface, store)
}

/** A grant at the Collaborator level; null for people and Operator-level agents (no target rule). */
function collaboratorGrant(ctx: ControlSurfaceContext) {
  const auth = ctx.requestAuth
  return auth?.kind === 'session-grant' && auth.control?.level !== 'operator' ? auth.grant : null
}

/**
 * Whether the creation-tree rule binds this caller: every session grant below the Operator level
 * except the person's shell (`GrantControl.personShell`, computed once per request next to the
 * level). Null for people, Operator-level agents and the person's shell.
 */
export function creationTreeBoundGrant(ctx: ControlSurfaceContext) {
  const auth = ctx.requestAuth
  return auth?.kind === 'session-grant' &&
    auth.control?.level !== 'operator' &&
    auth.control?.personShell !== true
    ? auth.grant
    : null
}

/**
 * Only a caller positively known to host an agent is offered the Operator level; in doubt (the
 * fact absent or unreadable) a refusal says what a person can do instead.
 */
function hostsNoAgent(ctx: ControlSurfaceContext): boolean {
  const auth = ctx.requestAuth
  return auth?.kind === 'session-grant' && auth.control?.hostsAgent !== true
}

/** How a bound caller is refused a restart of an agent its tree did not start. */
export function restartRefusalKind(ctx: ControlSurfaceContext) {
  return hostsNoAgent(ctx) ? 'restart_agent_not_started' : 'restart_agent'
}

/**
 * A bound caller ends only sessions its own creation tree started (creation records decide, never
 * canvas membership). Undefined when no such rule applies to the caller.
 */
export function grantMayEndSession(
  ctx: ControlSurfaceContext,
  store: Pick<NodeControlAppStateStore, 'nodeLineage'>,
): EndSessionRule | undefined {
  const grant = creationTreeBoundGrant(ctx)
  if (!grant) {
    return undefined
  }
  return {
    allows: async nodeId =>
      grant.nodeId !== null &&
      (await isSelfOrRecordedDescendant(store.nodeLineage, grant.nodeId, nodeId)),
    refusal: hostsNoAgent(ctx) ? 'end_session_not_started' : 'end_session',
  }
}

function projectsOf(state: NodeControlAppState, ids: ReturnType<typeof grantTargetIds>) {
  const projects = new Set<string>()
  for (const workspace of state.workspaces) {
    if (
      ids.project.includes(workspace.id) ||
      workspace.nodes.some(
        node =>
          ids.node.includes(node.id) ||
          (node.sessionId !== null && ids.session.includes(node.sessionId)),
      ) ||
      workspace.spaces.some(space => ids.space.includes(space.id))
    ) {
      projects.add(workspace.id)
    }
  }
  return projects
}

function sessionNode(
  state: NodeControlAppState,
  ids: ReturnType<typeof grantTargetIds>,
): NodeControlNode | null {
  for (const workspace of state.workspaces) {
    const node = workspace.nodes.find(
      candidate =>
        ownsNodeSession(candidate) &&
        (ids.node.includes(candidate.id) ||
          (candidate.sessionId !== null && ids.session.includes(candidate.sessionId))),
    )
    if (node) {
      return node
    }
  }
  return null
}

/** Operations that may address a session by its id alone (no node): their handlers act on it. */
const SESSION_ADDRESSED_OPERATIONS: ReadonlySet<string> = new Set(['session.kill', 'agent.prompt'])

/**
 * A session addressed by id alone that no saved window owns: its project and its creator cannot be
 * known (a session between spawn and save, a stale id, a remote or windowless session), so a grant
 * below the Operator level may not act on it. The grant's own session is its own, window or not.
 */
function addressesUnownedSession(
  state: NodeControlAppState,
  operationId: string,
  ids: ReturnType<typeof grantTargetIds>,
  grant: NonNullable<ReturnType<typeof collaboratorGrant>>,
): boolean {
  if (!SESSION_ADDRESSED_OPERATIONS.has(operationId) || ids.node.length > 0) {
    return false
  }
  return ids.session.some(
    sessionId =>
      sessionId !== grant.sessionId &&
      !state.workspaces.some(workspace =>
        workspace.nodes.some(node => ownsNodeSession(node) && node.sessionId === sessionId),
      ),
  )
}

/**
 * The one seam every canvas, runtime and coordinate request of a session grant passes (after its
 * payload is validated, before its handler runs). At the Collaborator level every target must be
 * in the grant's own project; a caller bound by the creation-tree rule may stop or kill only a
 * live session its tree started; a session addressed by id that no window owns is refused (its
 * project cannot be shown). Unknown node, Space and project ids pass: the handler answers
 * not-found as for anyone. Per-row rules of bulk closes (node.delete, space.archive) run in their
 * use cases with `grantMayEndSession`.
 */
export function assertGrantTarget(
  surface: ControlSurface,
  ctx: ControlSurfaceContext,
  operationId: string,
  payload: unknown,
): Promise<void> | null {
  // Decided synchronously when the rule does not apply: a request it does not concern (every
  // person's request) gains no await, so its interleaving with concurrent work is unchanged.
  const grant = collaboratorGrant(ctx)
  const fields = grantWriteTargets(operationId)
  const readStore = stores.get(surface)
  if (!grant || !fields || 'none' in fields || !readStore) {
    return null
  }
  const ids = grantTargetIds(operationId, payload)
  if (Object.values(ids).every(list => list.length === 0)) {
    return null
  }
  return checkGrantTarget(ctx, operationId, grant, ids, readStore)
}

/**
 * The same project rule for a target a handler resolves itself (a plugin view's canvas node):
 * below the Operator level the node must be in the grant's own project.
 */
export async function assertGrantNodeTarget(
  surface: ControlSurface,
  ctx: ControlSurfaceContext,
  operationId: string,
  nodeId: string | null,
): Promise<void> {
  const grant = collaboratorGrant(ctx)
  const readStore = stores.get(surface)
  if (!grant || nodeId === null || !readStore) {
    return
  }
  await checkGrantTarget(
    ctx,
    operationId,
    grant,
    { node: [nodeId], space: [], project: [], session: [] },
    readStore,
  )
}

async function checkGrantTarget(
  ctx: ControlSurfaceContext,
  operationId: string,
  grant: NonNullable<ReturnType<typeof collaboratorGrant>>,
  ids: ReturnType<typeof grantTargetIds>,
  readStore: () => Promise<GuardStore>,
): Promise<void> {
  const store = await readStore()
  const state = await store.readAppState()
  if (!state) {
    // Targets that cannot be checked are not passed: the request waits for app state.
    throw createAppError('persistence.unavailable', {
      debugMessage: `${operationId}: app state is not available to check its targets. Nothing was changed.`,
    })
  }
  if ([...projectsOf(state, ids)].some(projectId => projectId !== grant.projectId)) {
    const auth = ctx.requestAuth
    throw grantTargetRefusal(
      otherProjectRefusalKind(
        auth?.kind === 'session-grant' ? auth.control?.hostsAgent : undefined,
      ),
      operationId,
    )
  }
  const rule = grantMayEndSession(ctx, store)
  if (addressesUnownedSession(state, operationId, ids, grant)) {
    const auth = ctx.requestAuth
    throw operationId === 'session.kill' && rule
      ? grantTargetRefusal(rule.refusal, operationId)
      : grantTargetRefusal(
          otherProjectRefusalKind(
            auth?.kind === 'session-grant' ? auth.control?.hostsAgent : undefined,
          ),
          operationId,
        )
  }
  if (operationId !== 'session.stopNode' && operationId !== 'session.kill') {
    return
  }
  const node = sessionNode(state, ids)
  if (
    node &&
    rule &&
    sessionMayBeLive(node, store.observeTerminalRun) &&
    !(await rule.allows(node.id))
  ) {
    throw grantTargetRefusal(rule.refusal, operationId, { nodeId: node.id })
  }
}
