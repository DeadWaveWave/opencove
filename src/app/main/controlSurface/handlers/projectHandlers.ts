import { registerOperation } from '../registerOperation'
import {
  projectListOperation,
  projectRemoveOperation,
  projectRenameOperation,
} from '../../../../shared/contracts/controlSurface/operations/domains/project'
import {
  removeProject,
  renameProject,
  type NodeControlTerminalRunObserver,
} from '../../../../contexts/workspace/application'
import type { WorkerTopologyStore } from '../topology/topologyStore'
import { toNodeControlStateStore } from './nodeControlStateStore'
import type { ControlSurface } from '../controlSurface'
import type { PersistenceStore } from '../../../../platform/persistence/sqlite/PersistenceStore'
import { normalizePersistedAppState } from '../../../../platform/persistence/sqlite/normalize'
import type { ListProjectsResult } from '../../../../shared/contracts/dto'

type RuntimeHook = (id: string) => Promise<void> | void

export function registerProjectHandlers(
  controlSurface: ControlSurface,
  getPersistenceStore: () => Promise<PersistenceStore>,
  runtime?: {
    topology: Pick<WorkerTopologyStore, 'listMounts'>
    killSession: RuntimeHook
    closeWebsiteNode?: RuntimeHook
    closePluginNode?: RuntimeHook
    /** The terminal run record, so a removal preview knows which terminals are running. */
    observeTerminalRun?: NodeControlTerminalRunObserver
  },
): void {
  // Project writes share one lane so two removals or a rename never replan against each other.
  let lane: Promise<unknown> = Promise.resolve()
  const queued = <T>(task: () => Promise<T>): Promise<T> => {
    const next = lane.then(task, task)
    lane = next.catch(() => undefined)
    return next
  }
  registerOperation(controlSurface, projectRenameOperation, {
    handle: async (ctx, input) =>
      queued(async () =>
        renameProject({
          store: toNodeControlStateStore(await getPersistenceStore()),
          input,
          assertActive: ctx.assertActive,
        }),
      ),
    defaultErrorCode: 'common.unexpected',
  })
  registerOperation(controlSurface, projectRemoveOperation, {
    handle: async (ctx, input) =>
      queued(async () => {
        const grant = ctx.requestAuth?.kind === 'session-grant' ? ctx.requestAuth.grant : null
        return removeProject({
          store: {
            ...toNodeControlStateStore(await getPersistenceStore()),
            observeTerminalRun: runtime?.observeTerminalRun,
          },
          runtime: {
            killSession: runtime?.killSession ?? (() => undefined),
            closeWebsiteNode: runtime?.closeWebsiteNode,
            closePluginNode: runtime?.closePluginNode,
          },
          listMounts: async projectId =>
            ((await runtime?.topology.listMounts({ projectId }))?.mounts ?? [])
              .toSorted((a, b) => a.sortOrder - b.sortOrder)
              .map(mount => ({
                mountId: mount.mountId,
                name: mount.name,
                rootPath: mount.rootPath,
                endpointId: mount.endpointId,
              })),
          input,
          caller: grant
            ? { projectId: grant.projectId, nodeId: grant.nodeId, sessionId: grant.sessionId }
            : null,
          assertActive: ctx.assertActive,
        })
      }),
    defaultErrorCode: 'common.unexpected',
  })
  registerOperation(controlSurface, projectListOperation, {
    handle: async (): Promise<ListProjectsResult> => {
      const store = await getPersistenceStore()
      const normalized = normalizePersistedAppState(await store.readAppState())
      const workspaces = normalized?.workspaces ?? []

      // activeWorkspaceId is a placeholder (each window keeps its own selection): not reported.
      return {
        projects: workspaces.map(workspace => ({
          id: workspace.id,
          name: workspace.name,
          path: workspace.path,
          worktreesRoot: workspace.worktreesRoot,
          activeSpaceId: workspace.activeSpaceId,
        })),
      }
    },
    defaultErrorCode: 'common.unexpected',
  })
}
