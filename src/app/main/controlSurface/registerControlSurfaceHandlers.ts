import { registerAgentPromptHandlers } from './handlers/agentPromptHandlers'
import { registerWorkspaceBootstrapHandlers } from './handlers/workspaceBootstrapHandlers'
import { registerAgentRunStateHandlers } from './handlers/agentRunStateHandlers'
import { registerAgentReloadHandlers } from './handlers/agentReloadHandlers'
import { registerPluginHostHandlers } from './handlers/pluginHostHandlers'
import type { ControlSurfaceContext } from './types'
import type { PluginDistributionService } from '@contexts/plugins/application/PluginDistributionService'
import type { PluginInstallationManager } from '../../../contexts/plugins/application/PluginInstallationManager'
import type { ControlSurface } from './controlSurface'
import type { ApprovedWorkspaceStore } from '../../../contexts/workspace/infrastructure/approval/ApprovedWorkspaceStoreCore'
import type { PersistenceStore } from '../../../platform/persistence/sqlite/PersistenceStore'
import type { WebSessionManager } from './http/webSessionManager'
import type { WorkerTopologyStore } from './topology/topologyStore'
import type { MultiEndpointPtyRuntime } from './ptyStream/multiEndpointPtyRuntime'
import type { PtyStreamHub } from './ptyStream/ptyStreamHub'
import type { SyncEventPayload } from '../../../shared/contracts/dto'
import { registerSystemHandlers } from './handlers/systemHandlers'
import { registerActivityHandlers } from './handlers/activityHandlers'
import type { GrantActivityLog } from './http/grantActivityLog'
import { registerProjectHandlers } from './handlers/projectHandlers'
import { registerSpaceLifecycleHandlers } from './handlers/spaceLifecycleHandlers'
import { registerSpaceHandlers } from './handlers/spaceHandlers'
import { registerFilesystemHandlers } from './handlers/filesystemHandlers'
import { registerFilesystemMountHandlers } from './handlers/filesystemMountHandlers'
import { registerGitWorktreeHandlers } from './handlers/gitWorktreeHandlers'
import { registerGitWorktreeMountHandlers } from './handlers/gitWorktreeMountHandlers'
import { registerIntegrationGitHubHandlers } from './handlers/integrationGithubHandlers'
import { registerIntegrationGitHubMountHandlers } from './handlers/integrationGithubMountHandlers'
import { registerWorktreeHandlers } from './handlers/worktreeHandlers'
import { registerWorkspaceHandlers } from './handlers/workspaceHandlers'
import { registerAgentSessionCatalogHandlers } from './handlers/agentSessionCatalogHandlers'
import { registerSessionHandlers } from './handlers/sessionHandlers'
import { assertAgentExecutablePresent } from './handlers/agentLaunchExecutablePreflight'
import type { RuntimeFailureLog } from './runtimeFailureLog'
import { registerSessionStreamingHandlers } from './handlers/sessionStreamingHandlers'
import { registerTerminalAgentActivityHandlers } from './handlers/terminalAgentActivityHandlers'
import { registerPtyMountHandlers } from './handlers/ptyMountHandlers'
import { registerSyncHandlers } from './handlers/syncHandlers'
import { registerSettingsHandlers } from './handlers/settingsHandlers'
import { registerTopologyHandlers } from './handlers/topologyHandlers'
import { registerAuthHandlers } from './handlers/authHandlers'
import { registerNodeControlHandlers } from './handlers/nodeControlHandlers'
import { createTerminalRunRegistry, registerTerminalHandlers } from './handlers/terminalHandlers'
import { registerPluginHandlers } from './handlers/pluginHandlers'
import { registerPluginCommandHandlers } from './handlers/pluginCommandHandlers'
import type { EndpointHealthService } from './topology/endpointHealthService'
import type { NormalizedPersistedAppState } from '../../../platform/persistence/sqlite/normalize'
import type {
  TerminalRecoverySpawnAdmission,
  TerminalSpawnAdmission,
} from '../../../contexts/terminal/application/TerminalRuntimeAvailability'
import { readSshConfigHosts } from './topology/sshConfigReader'
import type { AgentProviderRegistry } from '../../../contexts/agent/application/services/AgentProviderRegistry'
import type { TerminalAgentActivityEnvironmentService } from '../../../contexts/agent/infrastructure/terminal-activity/TerminalAgentActivityEnvironmentService'
import { createStateRootApprover } from '../../../platform/persistence/sqlite/stateRootApproval'
import { installGrantTargetGuard } from './grantTargetGuard'
import { toNodeControlStateStore } from './handlers/nodeControlStateStore'
import { killSessionConfirmed } from './handlers/sessionStop'

export function registerControlSurfaceHandlers(
  controlSurface: ControlSurface,
  deps: {
    context: ControlSurfaceContext
    pluginDistribution?: PluginDistributionService
    plugins: PluginInstallationManager
    approvedWorkspaces: ApprovedWorkspaceStore
    userDataPath: string
    /** Where a terminal that could not be started is recorded; absent: stderr alone. */
    runtimeFailureLog?: RuntimeFailureLog
    topology: WorkerTopologyStore
    webSessions: WebSessionManager
    getPersistenceStore: () => Promise<PersistenceStore>
    ptyRuntime: MultiEndpointPtyRuntime
    ptyStreamHub: PtyStreamHub
    deleteEntry?: (uri: string) => Promise<void>
    publishSyncEvent?: (payload: SyncEventPayload) => number
    closeWebsiteNode?: (nodeId: string) => Promise<void> | void
    endpointHealth: EndpointHealthService
    agentSpawnRuntime?: import('../../../contexts/workspace/application/nodeSpawn/AgentSpawnRuntimePort').AgentSpawnRuntimePort
    appVersion: string | null
    deploymentId?: string | null
    instanceId?: string
    isReady?: () => boolean
    onStatePersisted?: (state: NormalizedPersistedAppState) => Promise<void>
    hasTerminalScrollbackCheckpoint?: () => Promise<boolean>
    restoreTerminalSession?: (input: {
      nodeId: string
      sessionId: string
      /** Size to register when neither a remote snapshot nor a checkpoint has one (#905). */
      fallbackGeometry: { cols: number; rows: number }
    }) => Promise<boolean>
    terminalSpawnAdmission: TerminalSpawnAdmission
    terminalRecoverySpawnAdmission: TerminalRecoverySpawnAdmission
    agentProviderRegistry: AgentProviderRegistry
    cleanupUnreferencedSession?: (id: string) => Promise<boolean>
    terminalAgentActivity?: TerminalAgentActivityEnvironmentService
    /** The record HTTP admission writes; read by activity.list. */
    grantActivity: Pick<GrantActivityLog, 'list'>
  },
): void {
  registerActivityHandlers(controlSurface, deps.grantActivity)
  const deliveries = registerAgentPromptHandlers(
    controlSurface,
    deps.ptyStreamHub,
    deps.agentProviderRegistry,
  )
  registerAgentRunStateHandlers(
    controlSurface,
    deps.ptyStreamHub,
    deliveries,
    deps.getPersistenceStore,
  )
  registerAgentReloadHandlers(controlSurface, {
    getPersistenceStore: deps.getPersistenceStore,
    publishSyncEvent: deps.publishSyncEvent,
  })
  registerSystemHandlers(controlSurface, {
    appVersion: deps.appVersion,
    deploymentId: deps.deploymentId,
    instanceId: deps.instanceId,
    isReady: deps.isReady,
    hasEventStream: Boolean(deps.ptyStreamHub.agentRuns.registry),
    hasBoundedAgentSpawning: () =>
      deps.getPersistenceStore().then(
        store =>
          Boolean(
            deps.agentSpawnRuntime &&
            typeof deps.ptyRuntime.kill === 'function' &&
            store.nodeLineage?.readAll &&
            store.isAppStateRevisionCurrent &&
            store.commitCreatedNodeState,
          ),
        () => false,
      ),
    hasTerminalScrollbackCheckpoint: deps.hasTerminalScrollbackCheckpoint,
    hasNodeLineage: () =>
      deps.getPersistenceStore().then(
        store => Boolean(store.nodeLineage && store.commitCreatedNodeState),
        () => false,
      ),
  })
  registerAuthHandlers(controlSurface, { webSessions: deps.webSessions })
  registerTopologyHandlers(controlSurface, {
    topology: deps.topology,
    approvedWorkspaces: deps.approvedWorkspaces,
    endpointHealth: deps.endpointHealth,
    readSshConfigHosts,
  })
  // One terminal run record for every reader: node DTOs, the grant guard and removal previews.
  const terminalRuns = createTerminalRunRegistry(deps.ptyStreamHub)
  registerProjectHandlers(controlSurface, deps.getPersistenceStore, {
    topology: deps.topology,
    observeTerminalRun: terminalRuns.observe,
    killSession: id => deps.ptyRuntime.kill(id),
    closeWebsiteNode: deps.closeWebsiteNode,
    closePluginNode: nodeId => deps.plugins.closeNodeViews(nodeId),
  })
  registerWorkspaceBootstrapHandlers(controlSurface, deps)
  registerSpaceHandlers(controlSurface, deps.getPersistenceStore)
  registerWorkspaceHandlers(controlSurface, {
    approvedWorkspaces: deps.approvedWorkspaces,
    userDataPath: deps.userDataPath,
  })
  registerFilesystemHandlers(controlSurface, {
    approvedWorkspaces: deps.approvedWorkspaces,
    deleteEntry: deps.deleteEntry,
  })
  registerFilesystemMountHandlers(controlSurface, {
    approvedWorkspaces: deps.approvedWorkspaces,
    topology: deps.topology,
    deleteEntry: deps.deleteEntry,
  })
  registerGitWorktreeHandlers(controlSurface, { approvedWorkspaces: deps.approvedWorkspaces })
  registerGitWorktreeMountHandlers(controlSurface, {
    approvedWorkspaces: deps.approvedWorkspaces,
    topology: deps.topology,
  })
  registerIntegrationGitHubHandlers(controlSurface, {
    approvedWorkspaces: deps.approvedWorkspaces,
  })
  registerIntegrationGitHubMountHandlers(controlSurface, {
    approvedWorkspaces: deps.approvedWorkspaces,
    topology: deps.topology,
  })
  registerWorktreeHandlers(controlSurface, {
    approvedWorkspaces: deps.approvedWorkspaces,
    getPersistenceStore: deps.getPersistenceStore,
    topology: deps.topology,
  })
  registerAgentSessionCatalogHandlers(controlSurface, {
    approvedWorkspaces: deps.approvedWorkspaces,
  })
  registerSessionHandlers(controlSurface, {
    assertAgentExecutable: assertAgentExecutablePresent,
    userDataPath: deps.userDataPath,
    approvedWorkspaces: deps.approvedWorkspaces,
    getPersistenceStore: deps.getPersistenceStore,
    ptyRuntime: deps.ptyRuntime,
    ptyStreamHub: deps.ptyStreamHub,
    topology: deps.topology,
    restoreTerminalSession: deps.restoreTerminalSession,
    terminalSpawnAdmission: deps.terminalSpawnAdmission,
    terminalRecoverySpawnAdmission: deps.terminalRecoverySpawnAdmission,
    agentProviderRegistry: deps.agentProviderRegistry,
    cleanupUnreferencedSession: deps.cleanupUnreferencedSession,
  })
  registerSessionStreamingHandlers(controlSurface, {
    approvedWorkspaces: deps.approvedWorkspaces,
    getPersistenceStore: deps.getPersistenceStore,
    ptyRuntime: deps.ptyRuntime,
    ptyStreamHub: deps.ptyStreamHub,
    topology: deps.topology,
    terminalSpawnAdmission: deps.terminalSpawnAdmission,
    terminalAgentActivity: deps.terminalAgentActivity,
    runtimeFailureLog: deps.runtimeFailureLog,
    terminalRuns,
  })
  registerTerminalAgentActivityHandlers(controlSurface, { ptyStreamHub: deps.ptyStreamHub })
  registerPtyMountHandlers(controlSurface, {
    approvedWorkspaces: deps.approvedWorkspaces,
    topology: deps.topology,
    ptyRuntime: deps.ptyRuntime,
    ptyStreamHub: deps.ptyStreamHub,
    terminalSpawnAdmission: deps.terminalSpawnAdmission,
    terminalAgentActivity: deps.terminalAgentActivity,
    runtimeFailureLog: deps.runtimeFailureLog,
  })
  registerTerminalHandlers(controlSurface, {
    getPersistenceStore: deps.getPersistenceStore,
    ptyStreamHub: deps.ptyStreamHub,
    terminalAgentLiveness: deps.terminalAgentActivity,
  })
  installGrantTargetGuard(controlSurface, async () => ({
    ...toNodeControlStateStore(await deps.getPersistenceStore()),
    observeTerminalRun: terminalRuns.observe,
    resolveMountProject: async mountId =>
      (await deps.topology.resolveMountTarget({ mountId }))?.projectId ?? null,
  }))
  registerNodeControlHandlers(controlSurface, {
    terminalRuns,
    readAgentRun: sessionId => deps.ptyStreamHub.observeAgentState(sessionId),
    cleanupManagedSession: deps.cleanupUnreferencedSession,
    killExactSession: id => killSessionConfirmed(deps.ptyRuntime, id),
    agentSpawnRuntime: deps.agentSpawnRuntime
      ? { ...deps.agentSpawnRuntime, isSessionActive: id => deps.ptyStreamHub.isSessionActive(id) }
      : undefined,
    topology: deps.topology,
    getPersistenceStore: deps.getPersistenceStore,
    publishSyncEvent: deps.publishSyncEvent,
    closeWebsiteNode: deps.closeWebsiteNode,
    closePluginNode: nodeId => deps.plugins.closeNodeViews(nodeId),
  })
  registerSpaceLifecycleHandlers(controlSurface, {
    terminalRuns,
    getPersistenceStore: deps.getPersistenceStore,
    approvedWorkspaces: deps.approvedWorkspaces,
    killExactSession: id => killSessionConfirmed(deps.ptyRuntime, id),
    closeWebsiteNode: deps.closeWebsiteNode,
    closePluginNode: nodeId => deps.plugins.closeNodeViews(nodeId),
  })
  registerPluginHostHandlers(controlSurface, deps)
  registerPluginHandlers(controlSurface, deps.plugins, deps.pluginDistribution)
  registerPluginCommandHandlers(controlSurface, {
    plugins: deps.plugins,
    getPersistenceStore: deps.getPersistenceStore,
    publishSyncEvent: deps.publishSyncEvent,
  })
  registerSettingsHandlers(controlSurface, deps.getPersistenceStore)
  registerSyncHandlers(controlSurface, deps.getPersistenceStore, {
    approveStateRoots: createStateRootApprover(deps.approvedWorkspaces),
    onStatePersisted: deps.onStatePersisted,
  })
}
