import { normalizeAgentSettings } from '../../../contexts/settings/domain'
import { normalizePersistedAppState } from '../../../platform/persistence/sqlite/normalize'
import type { IpcRegistrationDisposable } from './types'
import {
  registerAgentIpcHandlers,
  registerInstalledAgentIpcHandlers,
} from '../../../contexts/agent/presentation/main-ipc/register'
import { createAgentMainIpcPorts } from '../../../contexts/agent/infrastructure'
import { registerPtyIpcHandlers } from '../../../contexts/terminal/presentation/main-ipc/register'
import { createPtyRuntime } from '../../../contexts/terminal/presentation/main-ipc/runtime'
import { createMainTerminalProcessEngine } from '../terminal/mainTerminalProcessEngineFactory'
import { createPtyRuntimePorts } from '../terminal/ptyRuntimePorts'
import { registerTaskIpcHandlers } from '../../../contexts/task/presentation/main-ipc/register'
import { registerClipboardIpcHandlers } from '../../../contexts/clipboard/presentation/main-ipc/register'
import { registerWorkspaceIpcHandlers } from '../../../contexts/workspace/presentation/main-ipc/register'
import { createApprovedWorkspaceStore } from '../../../contexts/workspace/infrastructure/approval/ApprovedWorkspaceStore'
import {
  createApprovedRootsAdoptionMarker,
  createWorkerWorkspaceApproval,
  createWorkspacePathOpenerPort,
} from '../../../contexts/workspace/infrastructure'
import { createGitWorktreePort } from '../../../contexts/worktree/infrastructure'
import { createGitHubPullRequestPort } from '../../../contexts/integration/infrastructure'
import { createTaskTitlePort } from '../../../contexts/task/infrastructure'
import { resolve } from 'node:path'
import { registerWorktreeIpcHandlers } from '../../../contexts/worktree/presentation/main-ipc/register'
import { registerIntegrationIpcHandlers } from '../../../contexts/integration/presentation/main-ipc/register'
import { registerAppUpdateIpcHandlers } from '../../../contexts/update/presentation/main-ipc/register'
import { createAppUpdateService } from '../../../contexts/update/infrastructure/main/AppUpdateService'
import { registerReleaseNotesIpcHandlers } from '../../../contexts/releaseNotes/presentation/main-ipc/register'
import { createReleaseNotesService } from '../../../contexts/releaseNotes/infrastructure/main/ReleaseNotesService'
import { registerFilesystemIpcHandlers } from '../../../contexts/filesystem/presentation/main-ipc'
import { createLocalFileSystemPort } from '../../../contexts/filesystem/infrastructure'
import { app } from 'electron'
import type { PersistenceStore } from '../../../platform/persistence/sqlite/PersistenceStore'
import { createPersistenceStore } from '../../../platform/persistence/sqlite/PersistenceStore'
import { registerPersistenceIpcHandlers } from '../../../platform/persistence/sqlite/ipc/register'
import { registerWindowChromeIpcHandlers } from './registerWindowChromeIpcHandlers'
import { registerWindowMetricsIpcHandlers } from './registerWindowMetricsIpcHandlers'
import { registerDiagnosticsIpcHandlers } from './registerDiagnosticsIpcHandlers'
import { createIssueReportService } from '../../../contexts/issueReport/infrastructure/main/IssueReportService'
import { readHomeWorkerConfig } from '../../../contexts/settings/infrastructure/homeWorker/homeWorkerConfig'
import { registerIssueReportIpcHandlers } from '../../../contexts/issueReport/presentation/main-ipc/register'
import { createMainRuntimeDiagnosticsLogger } from '../runtimeDiagnostics'
import { registerSystemIpcHandlers } from '../../../contexts/system/presentation/main-ipc/register'
import {
  invokeControlSurface,
  type ControlSurfaceRemoteEndpoint,
  type ControlSurfaceRemoteEndpointResolver,
} from '../controlSurface/remote/controlSurfaceHttpClient'
import { createRemotePersistenceStore } from '../controlSurface/remote/remotePersistenceStore'
import { createRemotePtyRuntime } from '../controlSurface/remote/remotePtyRuntime'
import { registerWorkerSyncBridge } from '../controlSurface/remote/workerSyncBridge'
import { createSpaceLocalityResolver } from './spaceLocality'
import { registerLocalWorkerIpcHandlers } from './registerLocalWorkerIpcHandlers'
import { registerWorkerClientIpcHandlers } from './registerWorkerClientIpcHandlers'
import { registerCliIpcHandlers } from './registerCliIpcHandlers'
import { registerRemoteAgentIpcHandlers } from './registerRemoteAgentIpcHandlers'
import { registerWebsiteWindowIpcHandlers } from './registerWebsiteWindowIpcHandlers'
import { registerControlSurfaceIpcHandlers } from './registerControlSurfaceIpcHandlers'
import { readRuntimeAppVersion } from '../controlSurface/runtimeAppVersion'
import { createPersistedWorkspaceApprovalGate } from '../../../contexts/workspace/infrastructure/approval/PersistedWorkspaceApproval'
import { createStateRootApprover } from '../../../platform/persistence/sqlite/stateRootApproval'
import type { BrowserProfileStore } from '../../../contexts/browser/infrastructure/main/BrowserProfileStore'
import { createBrowserProfileStore } from '../../../contexts/browser/infrastructure/main/BrowserProfileStore'
import { registerBrowserProfileIpcHandlers } from '../../../contexts/browser/presentation/main-ipc/register'
import {
  cancelWebsiteWindowDownloadAcrossManagers,
  respondWebsiteWindowPermissionAcrossManagers,
} from '../websiteWindow/websiteWindowManagerRegistry'
import { getIssueReportBreadcrumbs } from '../diagnostics/issueReportBreadcrumbs'
import { collectPerformanceDiagnosticsSnapshot } from '../diagnostics/performanceDiagnosticsCollector'
import type { AgentSessionTitleCacheStore } from '../../../contexts/agent/infrastructure/cli/AgentSessionTitleCacheStore'
import { createAgentSessionTitleCacheStore } from '../../../contexts/agent/infrastructure/cli/AgentSessionTitleCacheStore'

export type { IpcRegistrationDisposable } from './types'

export function registerIpcHandlers(deps?: {
  ptyRuntime?: ReturnType<typeof createPtyRuntime>
  approvedWorkspaces?: ReturnType<typeof createApprovedWorkspaceStore>
  workerEndpoint?: ControlSurfaceRemoteEndpoint
  workerEndpointResolver?: ControlSurfaceRemoteEndpointResolver
  /** True when the Home Worker runs on this computer (its `local` endpoint is this machine). */
  workerIsLocal?: boolean
}): IpcRegistrationDisposable {
  const approvedWorkspaces = deps?.approvedWorkspaces ?? createApprovedWorkspaceStore()
  const appUpdateService = createAppUpdateService()
  const releaseNotesService = createReleaseNotesService()
  const workerEndpointResolver =
    deps?.workerEndpointResolver ??
    (deps?.workerEndpoint ? async () => deps.workerEndpoint ?? null : null)

  const ptyRuntime = workerEndpointResolver
    ? createRemotePtyRuntime({ endpointResolver: workerEndpointResolver })
    : (deps?.ptyRuntime ??
      createPtyRuntime({
        processEngine: createMainTerminalProcessEngine(),
        ...createPtyRuntimePorts(),
      }))

  let persistenceStorePromise: Promise<PersistenceStore> | null = null
  let browserProfileStorePromise: Promise<BrowserProfileStore> | null = null
  let agentSessionTitleCacheStorePromise: Promise<AgentSessionTitleCacheStore> | null = null
  const getPersistenceStore = async (): Promise<PersistenceStore> => {
    if (persistenceStorePromise) {
      return await persistenceStorePromise
    }

    const nextStorePromise = (
      workerEndpointResolver
        ? Promise.resolve(createRemotePersistenceStore(workerEndpointResolver))
        : (() => {
            const dbPath = resolve(app.getPath('userData'), 'opencove.db')
            return createPersistenceStore({ dbPath })
          })()
    ).catch(error => {
      if (persistenceStorePromise === nextStorePromise) {
        persistenceStorePromise = null
      }

      throw error
    })
    persistenceStorePromise = nextStorePromise
    return await persistenceStorePromise
  }

  const getBrowserProfileStore = async (): Promise<BrowserProfileStore> => {
    if (browserProfileStorePromise) {
      return await browserProfileStorePromise
    }

    const dbPath = resolve(app.getPath('userData'), 'opencove.db')
    const nextStorePromise = (async () => {
      if (!workerEndpointResolver) {
        await getPersistenceStore()
      }

      return await createBrowserProfileStore({ dbPath })
    })().catch(error => {
      if (browserProfileStorePromise === nextStorePromise) {
        browserProfileStorePromise = null
      }

      throw error
    })
    browserProfileStorePromise = nextStorePromise
    return await browserProfileStorePromise
  }

  const getAgentSessionTitleCacheStore = async (): Promise<AgentSessionTitleCacheStore> => {
    if (agentSessionTitleCacheStorePromise) {
      return await agentSessionTitleCacheStorePromise
    }

    const dbPath = resolve(app.getPath('userData'), 'opencove.db')
    const nextStorePromise = (async () => {
      // 与 browser store 同序:先确保主持久化 store 初始化(版本升级时的一次性
      // 备份在主 store 那边先跑),再开本 store 的连接。
      if (!workerEndpointResolver) {
        await getPersistenceStore()
      }

      const store = await createAgentSessionTitleCacheStore({ dbPath })
      // 一次性清理已删除会话的陈旧缓存行,best-effort、异步,不阻塞列表加载。
      setImmediate(() => {
        try {
          store.pruneMissing()
        } catch {
          // 清理失败无关紧要。
        }
      })
      return store
    })().catch(error => {
      if (agentSessionTitleCacheStorePromise === nextStorePromise) {
        agentSessionTitleCacheStorePromise = null
      }

      throw error
    })
    agentSessionTitleCacheStorePromise = nextStorePromise
    return await agentSessionTitleCacheStorePromise
  }

  const workspaceApprovedWorkspaces = workerEndpointResolver
    ? createWorkerWorkspaceApproval(approvedWorkspaces, async rootPath => {
        const endpoint = await workerEndpointResolver()
        if (!endpoint) {
          return false
        }
        const response = await invokeControlSurface(endpoint, {
          kind: 'command',
          id: 'workspace.approveRoot',
          payload: { path: rootPath },
        })
        return response.result?.ok === true
      })
    : approvedWorkspaces

  const startupApprovalRoots =
    process.env.NODE_ENV === 'test' && process.env.OPENCOVE_TEST_WORKSPACE
      ? [resolve(process.env.OPENCOVE_TEST_WORKSPACE)]
      : []

  const startupApprovedWorkspaces = createPersistedWorkspaceApprovalGate({
    approvedWorkspaces: workspaceApprovedWorkspaces,
    readAppState: async () => {
      const store = await getPersistenceStore()
      return await store.readAppState()
    },
    // Persisted state is data and never approves a root; only the one-time adoption of roots
    // stored before that rule does (#889). Main sees the approvals file unless the Worker is remote.
    adoption: createApprovedRootsAdoptionMarker({
      markerPath: resolve(app.getPath('userData'), 'approved-roots-adoption.json'),
      storePath:
        workerEndpointResolver && deps?.workerIsLocal !== true
          ? null
          : resolve(app.getPath('userData'), 'approved-workspaces.json'),
    }),
    extraRoots: startupApprovalRoots,
    onError: error => {
      const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
      process.stderr.write(
        `[opencove] Failed to hydrate approved workspaces from persistence: ${detail}\n`,
      )
    },
  })
  const guardedApprovedWorkspaces = startupApprovedWorkspaces.approvedWorkspaces

  const agentPorts = createAgentMainIpcPorts({
    getPersistenceStore,
    getAgentSessionTitleCacheStore,
    getUserDataPath: () => app.getPath('userData'),
    appVersion: readRuntimeAppVersion(),
  })

  const disposables: IpcRegistrationDisposable[] = [
    registerLocalWorkerIpcHandlers(),
    registerWorkerClientIpcHandlers(),
    registerControlSurfaceIpcHandlers({ endpointResolver: workerEndpointResolver }),
    registerCliIpcHandlers(),
    registerClipboardIpcHandlers(),
    registerAppUpdateIpcHandlers(appUpdateService),
    registerReleaseNotesIpcHandlers(releaseNotesService),
    registerWorkspaceIpcHandlers(
      guardedApprovedWorkspaces,
      createWorkspacePathOpenerPort(),
      undefined,
      {
        isSpaceLocal: createSpaceLocalityResolver({
          workerIsLocal: deps?.workerIsLocal === true,
          workerEndpointResolver: workerEndpointResolver ?? null,
        }),
      },
    ),
    registerFilesystemIpcHandlers(
      createLocalFileSystemPort(),
      guardedApprovedWorkspaces,
      workspaceApprovedWorkspaces,
      async () => {
        const state = normalizePersistedAppState(await (await getPersistenceStore()).readAppState())
        return normalizeAgentSettings(state?.settings).language
      },
    ),
    registerPersistenceIpcHandlers(getPersistenceStore, {
      // With a Worker the write goes to its sync handler, which approves in the Worker's store,
      // the one owner; Main's own store only reads that file. Standalone, Main is the owner.
      approveStateRoots: workerEndpointResolver
        ? async () => undefined
        : createStateRootApprover(guardedApprovedWorkspaces),
    }),
    registerWorktreeIpcHandlers(guardedApprovedWorkspaces, createGitWorktreePort()),
    registerIntegrationIpcHandlers(guardedApprovedWorkspaces, createGitHubPullRequestPort()),
    registerWindowChromeIpcHandlers(),
    registerWindowMetricsIpcHandlers(),
    registerDiagnosticsIpcHandlers(),
    registerIssueReportIpcHandlers(
      createIssueReportService({
        getUpdateState: () => appUpdateService.getState(),
        getPersistenceStore,
        workerEndpointResolver,
        readHomeWorkerConfig: async userDataPath =>
          await readHomeWorkerConfig(userDataPath, {
            allowStandaloneMode: false,
            allowRemoteMode: true,
          }),
        getBreadcrumbs: getIssueReportBreadcrumbs,
        collectProcessSnapshot: collectPerformanceDiagnosticsSnapshot,
      }),
    ),
    registerPtyIpcHandlers(ptyRuntime, guardedApprovedWorkspaces),
    workerEndpointResolver
      ? registerRemoteAgentIpcHandlers({
          endpointResolver: workerEndpointResolver,
          ptyRuntime,
          startupReady: startupApprovedWorkspaces.ready,
          // Tests start every agent through a stub, so what this computer has must not matter.
          registerInstalledAgents:
            deps?.workerIsLocal === true && process.env.NODE_ENV !== 'test'
              ? () => registerInstalledAgentIpcHandlers(agentPorts)
              : undefined,
        })
      : registerAgentIpcHandlers(ptyRuntime, guardedApprovedWorkspaces, agentPorts),
    registerTaskIpcHandlers(guardedApprovedWorkspaces, createTaskTitlePort()),
    registerSystemIpcHandlers({
      reportNotificationFailure: error =>
        createMainRuntimeDiagnosticsLogger('main-app').error(
          'system-notification-failed',
          'The operating system refused a system notification (macOS shows none for an unsigned app)',
          { error },
        ),
    }),
    registerBrowserProfileIpcHandlers(getBrowserProfileStore, {
      cancelDownload: cancelWebsiteWindowDownloadAcrossManagers,
      respondPermission: respondWebsiteWindowPermissionAcrossManagers,
    }),
    registerWebsiteWindowIpcHandlers(getBrowserProfileStore),
  ]

  if (workerEndpointResolver) {
    disposables.push(registerWorkerSyncBridge(workerEndpointResolver))
  }

  return {
    dispose: () => {
      const pending: Array<void | Promise<void>> = []
      for (let index = disposables.length - 1; index >= 0; index -= 1) {
        pending.push(disposables[index]?.dispose())
      }

      const storePromise = persistenceStorePromise
      persistenceStorePromise = null
      const browserStorePromise = browserProfileStorePromise
      browserProfileStorePromise = null
      const agentTitleCacheStorePromise = agentSessionTitleCacheStorePromise
      agentSessionTitleCacheStorePromise = null
      void Promise.resolve(storePromise)
        .then(store => {
          store?.dispose()
        })
        .catch(() => {
          // ignore
        })
      void Promise.resolve(browserStorePromise)
        .then(store => {
          store?.dispose()
        })
        .catch(() => {
          // ignore
        })
      void Promise.resolve(agentTitleCacheStorePromise)
        .then(store => {
          store?.dispose()
        })
        .catch(() => {
          // ignore
        })
      return Promise.allSettled(pending).then(() => undefined)
    },
  }
}
