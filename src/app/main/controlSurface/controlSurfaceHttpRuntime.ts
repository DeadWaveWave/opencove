import { createManagedClaudeClearRuntime } from './managedClaudeClearRuntime'
import { createTerminalGeometryRecorder } from './terminalGeometryRecorder'
import { createAgentExitRecorder } from './agentExitRecorder'
import { toNodeControlStateStore } from './handlers/nodeControlStateStore'
import { createAgentSpawnRuntime } from './agentSpawnRuntime'
import { createCanvasSpawnRunner } from './createCanvasSpawnRunner'
import { createManagedClaudeDeliveryRuntime } from './managedClaudeDeliveryRuntime'
import { createWorkerAgentRuntime } from './createWorkerAgentRuntime'
import { withAgentRunBindings } from './agentRunStatePersistence'
import { createSessionGrantPtyRuntime } from './sessionGrantPtyRuntime'
import { resolveWorkerCliScriptPath } from '../../../shared/runtime/opencoveRuntimePaths'
import { PluginDistributionService } from '@contexts/plugins/application/PluginDistributionService'
import { GitPluginSources } from '@contexts/plugins/infrastructure/GitPluginSources'
import { registerPluginDistributionHandlers } from './handlers/pluginDistributionHandlers'
import { resolve } from 'node:path'
import { PluginInstallationManager } from '../../../contexts/plugins/application/PluginInstallationManager'
import { LocalPluginFiles } from '../../../contexts/plugins/infrastructure/LocalPluginFiles'
import { NodePluginBackend } from '../../../contexts/plugins/infrastructure/NodePluginBackend'
import { randomUUID } from 'node:crypto'
import { ManagedSshEndpointOperationOwner } from '../../../contexts/topology/application/ManagedSshEndpointOperationOwner'
import { createManagedSshOperationDiagnosticSink } from './topology/managedSshOperationDiagnostics'
import type { ServerResponse } from 'node:http'
import { createRuntimeFailureLog } from './runtimeFailureLog'
import { createUnexpectedErrorLog } from './unexpectedErrorLog'
import { createControlSurface } from './controlSurface'
import { WebSessionManager } from './http/webSessionManager'
import { createControlToken } from './http/createControlToken'
import { createLazyPersistenceStore } from './http/lazyPersistenceStore'
import { publishLiveSyncEvent } from './http/publishSyncEvent'
import type { SyncEventPayload } from './http/syncSse'
import { createPtyStreamService, PTY_STREAM_PROTOCOL_VERSION } from './ptyStream/ptyStreamService'
import { observeTerminalAgentActivity } from './sessionAgentHosting'
import { createMultiEndpointPtyRuntime } from './ptyStream/multiEndpointPtyRuntime'
import type { RegisterControlSurfaceHttpServerOptions } from './controlSurfaceHttpServerOptions'
import { readMountCanonicalRoot } from './topology/mountCanonicalRoot'
import { createWorkerTopologyStore } from './topology/topologyStore'
import { registerControlSurfaceHandlers } from './registerControlSurfaceHandlers'
import { createManagedSshEndpointRuntime } from './topology/managedSshEndpointRuntime'
import { createEndpointHealthService } from './topology/endpointHealthService'
import type { NormalizedPersistedAppState } from '../../../platform/persistence/sqlite/normalize'
import { createControlSurfaceTerminalRecoveryRuntime } from './terminalRecovery/controlSurfaceTerminalRecoveryRuntime'
import { TerminalRuntimeAvailability } from '../../../contexts/terminal/application/TerminalRuntimeAvailability'
import { initializeTerminalRuntimeAvailability } from './terminalRecovery/terminalRuntimeStartup'
import { createControlSurfaceHttpServerContext } from './controlSurfaceHttpServerContext'
import { createTerminalAgentActivityRuntime } from './terminalAgentActivityRuntime'
import { normalizeControlSurfaceAppVersion } from './controlSurfaceHttpServer.contract'
import { OWN_VERSION } from '../../../shared/contracts/controlSurface/clientVersion'
import { createSupportedWorkerGate } from './remote/supportedWorkerGate'
import type {
  ControlSurfaceHttpListener,
  ControlSurfaceHttpRuntime,
  ControlSurfaceWebAccessPolicy,
} from './controlSurfaceHttpRuntime.contract'
import { createControlSurfaceHttpRequestHandler } from './controlSurfaceHttpRequestHandler'
import { readGrantControl } from './http/sessionGrantControlLevel'
import { agentsMayOpenWebSessions } from '../../../contexts/settings/domain'
import { GrantActivityLog } from './http/grantActivityLog'
import { createControlSurfaceHttpListener } from './controlSurfaceHttpListener'
import { ControlSurfaceAcceptedRequestOwner } from './controlSurfaceAcceptedRequestOwner'
import { ManagedRuntimeMaintenance } from '../../../contexts/topology/application/ManagedRuntimeMaintenance'
import { registerManagedRuntimeHandlers } from './handlers/managedRuntimeHandlers'
import { registerWorkerShutdownHandlers } from './handlers/workerShutdownHandlers'
import { PluginViewLifecycle } from './pluginViewLifecycle'
const PTY_STREAM_DEFAULT_REPLAY_WINDOW_MAX_BYTES = 400_000
export function createControlSurfaceHttpRuntime(
  options: RegisterControlSurfaceHttpServerOptions,
): ControlSurfaceHttpRuntime {
  const instanceId = randomUUID()
  const { turnArchive, agentRuns } = createWorkerAgentRuntime(instanceId, options, () =>
    persistence.getPersistenceStore(),
  )
  agentRuns.subscribeProjections(projection => options.desktopPtyStateSink?.(projection))
  // Another Worker, an app or a CLI refuses a Worker that does not name its version.
  const appVersion = normalizeControlSurfaceAppVersion(options.appVersion) ?? OWN_VERSION
  const pluginFiles = new LocalPluginFiles(options.userDataPath, process.platform, appVersion)
  const plugins = new PluginInstallationManager({
    files: pluginFiles,
    backend: new NodePluginBackend(resolve(__dirname, 'pluginHost.js')),
    createId: randomUUID,
    reservedIds: [],
    scheduleViewExpiry: expire => {
      const timer = setTimeout(expire, 180_000)
      timer.unref()
      return () => clearTimeout(timer)
    },
  })
  const pluginDistribution = new PluginDistributionService(
    plugins,
    pluginFiles,
    new GitPluginSources(options.userDataPath),
  )
  const pluginViews = new PluginViewLifecycle(plugins)
  const token = options.token ?? createControlToken()
  const webSessions = new WebSessionManager(resolve(options.userDataPath))
  const clientLifetime = new AbortController()
  const ctx = createControlSurfaceHttpServerContext({
    signal: clientLifetime.signal,
    enableWebShell: options.enableWebShell === true,
    ptyProtocolVersion: PTY_STREAM_PROTOCOL_VERSION,
    replayWindowMaxBytes: PTY_STREAM_DEFAULT_REPLAY_WINDOW_MAX_BYTES,
  })
  let webAccessPolicy: ControlSurfaceWebAccessPolicy = {
    enabled: options.enableWebShell === true,
    passwordRequired: Boolean(options.webUiPasswordHash),
  }
  const managedSshRuntime = createManagedSshEndpointRuntime({ appVersion })
  const managedSshOperations = new ManagedSshEndpointOperationOwner({
    preparationPort: managedSshRuntime,
    createOperationId: randomUUID,
    now: Date.now,
    diagnosticSink: createManagedSshOperationDiagnosticSink(options.userDataPath),
  })
  const assertSupportedWorker = createSupportedWorkerGate()
  const topologyStore = createWorkerTopologyStore({
    userDataPath: options.userDataPath,
    disposeManagedSshEndpointRuntime: async access => {
      const operationDrain = managedSshOperations.disposeEndpoint(access.endpointId)
      const resourceDrain = managedSshRuntime.disposeEndpoint(access)
      await Promise.all([operationDrain, resourceDrain])
    },
    readCanonicalRoot: async root =>
      await readMountCanonicalRoot(root, {
        approvedWorkspaces: options.approvedWorkspaces,
        resolveConnection: endpointId => topology.resolveRemoteEndpointConnection(endpointId),
      }),
  })
  const topology: typeof topologyStore = {
    ...topologyStore,
    updateManagedSshEndpoint: input =>
      managedSshOperations.withEndpointMutation(
        input.endpointId,
        async () => await topologyStore.updateManagedSshEndpoint(input),
      ),
    removeEndpoint: input =>
      managedSshOperations.withEndpointMutation(
        input.endpointId,
        async () => await topologyStore.removeEndpoint(input),
      ),
    resolveRemoteEndpointConnection: async (endpointId, checkOptions) => {
      const assertAdmission = managedSshOperations.captureAdmission(endpointId)
      const access = await topologyStore.resolveEndpointRuntimeAccess(endpointId)
      assertAdmission()
      if (
        !access ||
        (access.kind !== 'manual' && managedSshOperations.hasActiveOperation(endpointId))
      ) {
        return null
      }
      const name = access.endpoint.displayName
      const connection =
        access.kind === 'manual'
          ? access.connection
          : await managedSshRuntime.resolveConnection({
              endpointId,
              displayName: name,
              token: access.token,
              ssh: access.managedSsh,
            })
      if (connection) {
        await assertSupportedWorker({ name, connection, endpointId }, checkOptions)
        assertAdmission()
      }
      return connection
    },
  }
  const endpointHealth = createEndpointHealthService({
    topology,
    managedRuntime: managedSshRuntime,
    operations: managedSshOperations,
  })
  const agentHookChannels =
    options.agentHookChannels ?? (options.claudeHookChannel ? [options.claudeHookChannel] : [])
  const terminalAgents = createTerminalAgentActivityRuntime({
    getPersistenceStore: () => getPersistenceStore(),
    userDataPath: options.userDataPath,
    agentHookChannels,
    agentProviderRegistry: options.agentProviderRegistry,
    appVersion,
    desktopMetadataSink: options.desktopPtyMetadataSink,
    disposeSessionStateWatcher: options.ptyRuntime.disposeSessionStateWatcher,
  })
  const agentProviderRegistry = terminalAgents.agentProviderRegistry
  let privateControlUrl = ''
  const spawnRuntime = createAgentSpawnRuntime(options.ptyRuntime)
  const sessionAccess = createSessionGrantPtyRuntime({
    runtime: spawnRuntime.runtime,
    onSpawnIdentity: (sessionId, nodeId) => agentRuns.captureLaunchIdentity(sessionId, nodeId),
    controlUrl: () => privateControlUrl,
    cliPath: resolveWorkerCliScriptPath(__dirname),
    ensureAssets: terminalAgents.ensureAssets,
  })
  const ptyRuntime = createMultiEndpointPtyRuntime({
    localRuntime: sessionAccess.runtime,
    topology,
    disposeLocalRuntime: options.ownsPtyRuntime === true,
    agentStateSources: terminalAgents.stateSources,
    agentMetadataSources: terminalAgents.metadataSources,
  })
  // Declared before the stream service so its hub can report committed geometry; it reads the
  // store lazily, after `getPersistenceStore` below is initialized.
  const geometryRecorder = createTerminalGeometryRecorder({
    ...options.terminalGeometryTiming,
    getStore: async () => toNodeControlStateStore(await getPersistenceStore()),
    now: ctx.now,
    log: line => {
      process.stderr.write(line)
    },
  })
  const ptyStreamService = createPtyStreamService({
    onGeometryCommitted: event => geometryRecorder.observe(event),
    agentRuns,
    sessionGrants: sessionAccess.grants,
    token,
    webSessions,
    now: ctx.now,
    ptyRuntime,
    replayWindowMaxBytes: PTY_STREAM_DEFAULT_REPLAY_WINDOW_MAX_BYTES,
    allowQueryToken: true,
  })
  const persistence = createLazyPersistenceStore({
    strictRecovery: options.strictPersistence,
    userDataPath: options.userDataPath,
    dbPath: options.dbPath,
    createPersistenceStore: options.createPersistenceStore,
  })
  const agentClients = new Set<ServerResponse>()
  // The Worker that observed a PTY exit is the single writer of agent and terminal exit fields.
  const exitRecorder = createAgentExitRecorder({
    getStore: async () => toNodeControlStateStore(await getPersistenceStore()),
    now: ctx.now,
    log: line => {
      process.stderr.write(line)
    },
  })
  const disposeExitRecording = ptyRuntime.onExit(event => {
    // A stop requested on this Worker is part of the durable exit record (terminal `stopped`).
    const stopped = ptyStreamService.hub.observeSessionProcess(event.sessionId)?.stopped === true
    exitRecorder.observe({ ...event, ...(stopped ? { stopped: true } : {}) })
    geometryRecorder.onExit(event.sessionId)
  })
  // The recovery runtime is built after the store it observes. Until then, only the latest
  // committed state is kept, and it is replayed once the runtime exists.
  let observeCommittedState: (state: NormalizedPersistedAppState) => void = state => {
    earlyCommittedState = state
  }
  let earlyCommittedState: NormalizedPersistedAppState | null = null
  /** The terminal streams of Web sessions an agent opened end with those sessions. */
  const endAgentWebStreams = (ended: { previousGeneration: number } | null): void => {
    if (ended) {
      ptyStreamService.closeClients({ webSessionGeneration: ended.previousGeneration })
    }
  }
  const { syncClients, syncEventBuffer, commitPublisher, managedClaude, getPersistenceStore } =
    createManagedClaudeDeliveryRuntime({
      getStore: withAgentRunBindings(turnArchive.getPersistenceStore, agentRuns, state => {
        exitRecorder.reconcile(state)
        geometryRecorder.reconcile(state)
        observeCommittedState(state)
        endAgentWebStreams(
          webSessions.setAgentSessionsAllowed(agentsMayOpenWebSessions(state.settings)),
        )
      }),
      killExactRuntime: async id => {
        ptyRuntime.kill(id)
      },
      hasRuntime: id => ptyStreamService.hub.isSessionActive(id),
      desktopSink: options.desktopSyncEventSink,
      projectCommittedBinding: ({ binding }) => {
        if (binding.runtimeSessionId && binding.tuple.resumeSessionId) {
          ptyStreamService.hub.projectCommittedClaudeBinding(
            binding.runtimeSessionId,
            binding.tuple.resumeSessionId,
          )
        }
      },
    })
  const claudeClear = createManagedClaudeClearRuntime(agentHookChannels, managedClaude.owner)
  const terminalRuntimeAvailability = new TerminalRuntimeAvailability()
  let runtimeReady = false
  void plugins.start()
  const ready = (async () => {
    if (options.strictPersistence) {
      await (await getPersistenceStore()).readAppState()
    }
    await initializeTerminalRuntimeAvailability({
      getPersistenceStore,
      availability: terminalRuntimeAvailability,
    })
    await turnArchive.start()
    try {
      await managedClaude.ready()
    } catch (error) {
      // Nonstrict startup remains available with terminal admission closed. Launches still
      // require an authoritative store; warming the ownership coordinator cannot grant it.
      if (options.strictPersistence) {
        throw error
      }
    }
    runtimeReady = true
  })()
  const terminalRecovery = createControlSurfaceTerminalRecoveryRuntime({
    enabled: !options.createPersistenceStore,
    userDataPath: options.userDataPath,
    dbPath: options.dbPath,
    getPersistenceStore,
    ptyRuntime,
    ptyStreamService,
  })
  observeCommittedState = terminalRecovery.observeCommittedState
  if (earlyCommittedState) {
    observeCommittedState(earlyCommittedState)
  }
  const publishSyncEventToLiveClients = (payload: SyncEventPayload): number =>
    publishLiveSyncEvent({
      syncClients,
      payload,
      desktopSink: options.desktopSyncEventSink,
    })
  const maintenance = options.deploymentId
    ? new ManagedRuntimeMaintenance(
        () => options.ptyRuntime.isIdle?.() === true && managedSshOperations.isIdle(),
        options.activationId ?? null,
      )
    : null
  const canvasSpawnRunner = createCanvasSpawnRunner({
    managedClaude,
    terminalRuntimeAvailability,
    getPersistenceStore,
  })
  const runtimeFailureLog = createRuntimeFailureLog(options.userDataPath)
  const controlSurface = createControlSurface({
    onUnexpectedError: createUnexpectedErrorLog(runtimeFailureLog),
    run: (...args) => spawnRuntime.observeRequests(() => canvasSpawnRunner(...args)),
    enter: id =>
      maintenance &&
      !id.startsWith('worker.maintenance.') &&
      id !== 'worker.shutdown' &&
      id !== 'system.capabilities' &&
      id !== 'system.ping'
        ? maintenance.enter()
        : undefined,
  })
  if (maintenance && options.requestManagedShutdown) {
    registerManagedRuntimeHandlers(controlSurface, {
      maintenance,
      instanceId,
      requestShutdown: options.requestManagedShutdown,
    })
  }
  if (options.requestWorkerShutdown) {
    registerWorkerShutdownHandlers(controlSurface, {
      requestShutdown: options.requestWorkerShutdown,
    })
  }
  registerPluginDistributionHandlers(controlSurface, pluginDistribution)
  const grantActivity = new GrantActivityLog(options.userDataPath, {
    nodeTitles: async nodeIds => {
      const wanted = new Set(nodeIds)
      const state = await toNodeControlStateStore(await getPersistenceStore()).readAppState()
      return new Map(
        (state?.workspaces ?? []).flatMap(workspace =>
          workspace.nodes
            .filter(node => wanted.has(node.id) && node.title)
            .map(node => [node.id, node.title] as const),
        ),
      )
    },
  })
  registerControlSurfaceHandlers(controlSurface, {
    grantActivity,
    agentSpawnRuntime: spawnRuntime.port,
    context: ctx,
    plugins,
    pluginDistribution,
    deploymentId: options.deploymentId,
    instanceId,
    isReady: () => runtimeReady,
    approvedWorkspaces: options.approvedWorkspaces,
    userDataPath: options.userDataPath,
    runtimeFailureLog,
    topology,
    webSessions,
    getPersistenceStore,
    ptyRuntime,
    deleteEntry: options.deleteEntry,
    ptyStreamHub: ptyStreamService.hub,
    publishSyncEvent: publishSyncEventToLiveClients,
    closeWebsiteNode: options.closeWebsiteNode,
    endpointHealth,
    appVersion,
    // The commit hook has already scheduled the reconciliation; the save returns after it settled.
    onStatePersisted: () => terminalRecovery.settled(),
    hasTerminalScrollbackCheckpoint: terminalRecovery.isAvailable,
    restoreTerminalSession: terminalRecovery.restoreTerminalSession,
    terminalSpawnAdmission: terminalRuntimeAvailability,
    terminalRecoverySpawnAdmission: terminalRuntimeAvailability,
    agentProviderRegistry,
    cleanupUnreferencedSession: async id => {
      await managedClaude.ready()
      return managedClaude.owner.cleanup(id)
    },
    terminalAgentActivity: terminalAgents.activity,
  })
  let closed = false
  let disposePromise: Promise<void> | null = null
  const listeners = new Set<ControlSurfaceHttpListener>()
  const acceptedRequests = new ControlSurfaceAcceptedRequestOwner()
  let managedDrain: Promise<unknown> | undefined
  const beginShutdown = (): void => {
    if (closed) {
      return
    }
    closed = true
    // Shutdown kills every PTY; those deaths are not agent outcomes (R8).
    exitRecorder.close()
    clientLifetime.abort()
    const deadlineAt = performance.now() + 5000
    managedDrain = managedClaude
      .drainLaunches(deadlineAt)
      .then(() => claudeClear.drain(deadlineAt))
      .finally(() => {
        claudeClear.dispose()
        managedClaude.dispose()
        turnArchive.stop()
        sessionAccess.dispose()
        spawnRuntime.dispose()
      })
    plugins.beginShutdown()
    pluginViews.dispose()
    // Accepted long operations outlive HTTP handlers, but not runtime shutdown authority.
    void managedSshOperations.dispose().catch(() => undefined)
    void managedSshRuntime.dispose().catch(() => undefined)
    terminalRuntimeAvailability.beginShutdown()
    ptyStreamService.freezeIngress()
    for (const client of syncClients) {
      try {
        client.end()
      } catch {
        // ignore
      }
    }
    syncClients.clear()
    for (const client of agentClients) {
      client.end()
    }
    agentClients.clear()
    listeners.forEach(listener => {
      void listener.stopAccepting({ drainTimeoutMs: 0 }).catch(() => undefined)
    })
  }
  const handleRequest = createControlSurfaceHttpRequestHandler({
    sessionGrants: sessionAccess.grants,
    readGrantControl: grant =>
      readGrantControl(grant, {
        readAppState: async () => await (await persistence.getPersistenceStore()).readAppState(),
        readAgentState: sessionId => agentRuns.registry.get({ sessionId })?.state ?? null,
        readAgentActivity: sessionId =>
          observeTerminalAgentActivity(ptyStreamService.hub, terminalAgents.activity, sessionId),
        readLineageRoot: async nodeId => {
          const lineage = (await persistence.getPersistenceStore()).nodeLineage
          return lineage ? !(await lineage.readMany([nodeId])).has(nodeId) : false
        },
      }),
    grantActivity,
    plugins,
    ctx,
    token,
    webSessions,
    controlSurface,
    // Revision probes must not hydrate agent bindings before operation admission.
    getPersistenceStore: persistence.getPersistenceStore,
    syncClients,
    syncEventBuffer,
    agentRuns: agentRuns.registry,
    agentClients,
    desktopSyncEventSink: options.desktopSyncEventSink,
    getWebAccessPolicy: () => webAccessPolicy,
    isRuntimeClosed: () => closed,
  })
  return {
    token,
    appVersion,
    agentTurnArchive: turnArchive.port,
    ready,
    beginShutdown,
    registerHandlers: register => {
      if (closed || listeners.size > 0) {
        throw new Error('Control Surface handlers must be registered before listeners start.')
      }
      register(controlSurface)
    },
    listen: listenerOptions => {
      if (closed) {
        throw new Error('Control Surface runtime is closed.')
      }
      const listener = createControlSurfaceHttpListener({
        config: listenerOptions,
        isRuntimeClosed: () => closed,
        handleRequest,
        handleUpgrade: (req, socket, head, listenerConfig) => {
          if (pluginViews.tryHandleUpgrade(req, socket, head)) {
            return
          }
          ptyStreamService.handleUpgrade(req, socket, head, {
            listenerRole: listenerConfig.role,
            webAccessGeneration: listenerConfig.webAccessGeneration ?? null,
          })
        },
        onDisposed: disposed => {
          listeners.delete(disposed)
        },
        acceptedRequests,
      })
      if (listenerOptions.role !== 'web') {
        void listener.ready
          .then(address => {
            const host =
              address.bindHostname === '0.0.0.0'
                ? '127.0.0.1'
                : address.bindHostname === '::'
                  ? '::1'
                  : address.bindHostname
            privateControlUrl = `http://${host.includes(':') ? `[${host}]` : host}:${address.port}`
          })
          .catch(() => undefined)
      }
      listeners.add(listener)
      return listener
    },
    setWebAccessPolicy: policy => {
      webAccessPolicy = { ...policy }
      ctx.capabilities.webShell = policy.enabled
    },
    getWebAccessPolicy: () => ({ ...webAccessPolicy }),
    rotateWebSessionGeneration: () => {
      endAgentWebStreams(webSessions.endAgentSessions())
      return webSessions.invalidateAll()
    },
    closePtyStreamClients: filter => ptyStreamService.closeClients(filter),
    getPtyStreamInstanceId: () => ptyStreamService.instanceId,
    dispose: async () => {
      if (disposePromise) {
        return await disposePromise
      }
      const retiringListeners = [...listeners]
      beginShutdown()
      disposePromise = (async () => {
        await managedDrain
        await Promise.all(
          retiringListeners.map(async listener => {
            await listener.stopAccepting()
            listener.closeStreamingClients()
          }),
        )
        await acceptedRequests.sealAndDrain()
        await plugins.dispose()
        try {
          await terminalAgents.dispose()
        } catch {
          // ignore
        }
        await terminalRecovery.drainBeforeShutdown()
        try {
          ptyStreamService.dispose()
        } catch {
          // ignore
        }
        try {
          await ptyRuntime.dispose()
          await ptyRuntime.drainLaunchArtifacts()
        } catch {
          // ignore
        }
        disposeExitRecording()
        await exitRecorder.drain()
        // No PTY commits geometry any more and the store is still open: land the last resizes.
        await geometryRecorder.flush().catch(() => undefined)
        geometryRecorder.close()
        try {
          await managedSshOperations.dispose()
          await managedSshRuntime.dispose()
        } catch {
          // ignore
        }
        await terminalRecovery.dispose()
        turnArchive.dispose()
        try {
          commitPublisher.dispose()
          await persistence.dispose()
        } catch {
          // ignore
        }
      })()
      return await disposePromise
    },
  }
}
