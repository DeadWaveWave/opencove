import type {
  ProjectRemovalScope,
  RemoveProjectInput,
  RemoveProjectResult,
} from '../../../../shared/contracts/dto/projectControl'
import { createAppError } from '../../../../shared/errors/appError'
import { commitNodeMutation } from '../nodeControl/nodeMutationCommit'
import {
  requireNodeControlState,
  type NodeControlAppState,
  type NodeControlAppStateStore,
  type NodeControlNode,
} from '../nodeControl/nodeControlState'
import type { NodeControlRuntimeDeps } from '../nodeControl/nodeControlUseCases'
import { isNodeSessionLive } from '../nodeControl/nodeSessionLive'
import type { NodeControlTerminalRunObserver } from '../nodeControl/nodeControlState'

export type ProjectRemovalCaller = {
  projectId: string
  nodeId: string | null
  sessionId: string
} | null

type ProjectMount = ProjectRemovalScope['mounts'][number]

export interface ProjectRemovalPlan {
  nextState: NodeControlAppState
  id: string
  name: string
  path: string
  scope: Omit<ProjectRemovalScope, 'mounts'>
  /** Nodes whose runtimes are stopped after the removal is committed. */
  runtimeNodes: NodeControlNode[]
}

/** Window kinds whose view lives in the host and is closed through a runtime hook, as node delete does. */
const NODE_CLOSER_BY_KIND: Record<string, 'closeWebsiteNode' | 'closePluginNode'> = {
  website: 'closeWebsiteNode',
  plugin: 'closePluginNode',
}

function closerFor(kind: string) {
  return Object.hasOwn(NODE_CLOSER_BY_KIND, kind) ? NODE_CLOSER_BY_KIND[kind] : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** The renderer's removeWorkspace also drops the project's task templates and roles. */
function dropProjectSettings(settings: unknown, projectId: string): unknown {
  if (!isRecord(settings)) {
    return settings
  }
  let next = settings
  for (const key of ['taskPromptTemplatesByWorkspaceId', 'projectRolesByWorkspaceId']) {
    const table = settings[key]
    if (isRecord(table) && projectId in table) {
      const { [projectId]: _removed, ...rest } = table
      next = { ...next, [key]: rest }
    }
  }
  return next
}

/**
 * Pure plan of what removing a project does to the durable document. It mirrors the GUI's
 * removeWorkspace: the project (with its Spaces, nodes, archive records and collapse state) leaves
 * the list, the active project falls to the first remaining one when it was the removed one, and
 * its per-project agent settings go. Mounts and approved roots are not part of the document and
 * stay, as they do in the GUI.
 */
export function planProjectRemoval(
  state: NodeControlAppState,
  projectId: string,
  options: {
    caller: ProjectRemovalCaller
    includingSelf: boolean
    isManagedNode?: (nodeId: string) => boolean
    /** The terminal run observer: without it a terminal's liveness is its saved record only. */
    observeTerminalRun?: NodeControlTerminalRunObserver
  },
): ProjectRemovalPlan {
  const workspace = state.workspaces.find(candidate => candidate.id === projectId)
  if (!workspace) {
    throw createAppError('project.not_found', { debugMessage: `Unknown project id: ${projectId}` })
  }

  const { caller } = options
  const containsCaller =
    !!caller &&
    (caller.projectId === projectId ||
      workspace.nodes.some(
        node =>
          node.id === caller.nodeId || (!!node.sessionId && node.sessionId === caller.sessionId),
      ))
  if (containsCaller && !options.includingSelf) {
    // Not an authorization failure: the caller may remove it once it says so explicitly.
    const own = caller?.nodeId ? ` (${caller.nodeId})` : ''
    throw createAppError('common.invalid_input', {
      debugMessage: `Project "${workspace.name}" contains your own node${own}; removing it would close you. Nothing was changed. Pass includingSelf (CLI: --including-self) to remove it anyway.`,
      details: {
        reason: 'including_self_required',
        projectId,
        ...(caller?.nodeId ? { nodeId: caller.nodeId } : {}),
      },
    })
  }

  const byKind: Record<string, number> = {}
  for (const node of workspace.nodes) {
    byKind[node.kind] = (byKind[node.kind] ?? 0) + 1
  }
  // The GUI stops every node session except one a managed Claude binding owns. Ownership is read
  // here, before the commit: the binding is gone once the node is.
  const managed = new Set(
    workspace.nodes
      .filter(node => !!node.sessionId && (options.isManagedNode?.(node.id) ?? false))
      .map(node => node.id),
  )
  const runtimeNodes = workspace.nodes.filter(
    node => (!!node.sessionId && !managed.has(node.id)) || closerFor(node.kind) !== null,
  )

  const workspaces = state.workspaces.filter(candidate => candidate.id !== projectId)
  return {
    nextState: {
      ...state,
      activeWorkspaceId:
        state.activeWorkspaceId === projectId
          ? (workspaces[0]?.id ?? null)
          : state.activeWorkspaceId,
      workspaces,
      settings: dropProjectSettings(state.settings, projectId),
    },
    id: workspace.id,
    name: workspace.name,
    path: workspace.path,
    scope: {
      spaces: workspace.spaces.length,
      nodes: { total: workspace.nodes.length, byKind },
      sessions: workspace.nodes
        .filter(node => !!node.sessionId)
        .map(node => ({
          nodeId: node.id,
          kind: node.kind,
          title: node.title,
          sessionId: node.sessionId as string,
          status: node.status,
          live: isNodeSessionLive(node, options.observeTerminalRun),
          ...(managed.has(node.id) ? { kept: true } : {}),
        })),
      containsCaller,
    },
    runtimeNodes,
  }
}

export async function removeProject(options: {
  store: NodeControlAppStateStore
  runtime: Pick<NodeControlRuntimeDeps, 'killSession' | 'closeWebsiteNode' | 'closePluginNode'>
  listMounts: (projectId: string) => Promise<ProjectMount[]>
  input: RemoveProjectInput
  caller: ProjectRemovalCaller
  assertActive?: () => void
}): Promise<RemoveProjectResult> {
  const { projectId } = options.input
  const planOptions = {
    caller: options.caller,
    includingSelf: options.input.includingSelf === true,
    isManagedNode: options.store.isManagedNode,
    observeTerminalRun: options.store.observeTerminalRun,
  }
  const mounts = await options.listMounts(projectId)

  if (options.input.dryRun === true) {
    const state = requireNodeControlState(await options.store.readAppState())
    const plan = planProjectRemoval(state, projectId, planOptions)
    return {
      // What the real run would do: the project leaves the document.
      changed: true,
      dryRun: true,
      revision: await options.store.readAppStateRevision(),
      id: plan.id,
      name: plan.name,
      path: plan.path,
      scope: { ...plan.scope, mounts },
      activeProjectId: state.activeWorkspaceId,
      warnings: [],
    }
  }

  // COMMIT POINT: the CAS write of the document without the project. Until it succeeds nothing
  // has changed and no session has been touched, so a refusal or a lost race leaves everything
  // as it was (a lost race replans against the new snapshot, up to three attempts).
  // Sessions are stopped only after the commit, from the plan the commit carried, so a node
  // created concurrently is either in that plan or rejected by the CAS. A session that refuses
  // to stop never rolls the removal back: the project is already gone, the failure is reported
  // in runtimeCleanup.failed and as a warning, and the orphaned runtime is no longer
  // referenced by any node. This is the same order node delete uses; the GUI stops sessions
  // first and removes the project regardless of the outcome.
  const committed = await commitNodeMutation({
    store: options.store,
    assertActive: options.assertActive,
    allowEmptyWorkspaceOverwrite: true,
    plan: state => {
      const plan = planProjectRemoval(state, projectId, planOptions)
      return { state: plan.nextState, value: plan }
    },
  })

  const failed: string[] = []
  // runtimeNodes already excludes managed sessions (read in the plan); every stop has its own
  // catch, so nothing after the commit can turn a removal that happened into an error.
  const stops = committed.runtimeNodes.map(async node => {
    if (node.sessionId) {
      await Promise.resolve()
        .then(() => options.runtime.killSession(node.sessionId as string))
        .catch(() => {
          failed.push(node.sessionId as string)
        })
    }
    const closer = closerFor(node.kind)
    if (closer) {
      await Promise.resolve()
        .then(() => options.runtime[closer]?.(node.id))
        .catch(() => {
          failed.push(node.id)
        })
    }
  })
  await Promise.all(stops)

  return {
    changed: true,
    dryRun: false,
    revision: committed.revision,
    id: committed.id,
    name: committed.name,
    path: committed.path,
    scope: { ...committed.scope, mounts },
    runtimeCleanup: {
      attempted: committed.runtimeNodes.length > 0,
      ok: failed.length === 0,
      failed,
    },
    activeProjectId: committed.nextState.activeWorkspaceId,
    warnings: failed.length === 0 ? [] : ['runtime_stop_failed'],
  }
}
