import type { AgentRunSnapshot } from '@shared/contracts/dto/agentRunState'
import { useEffect } from 'react'
import type { Node } from '@xyflow/react'
import type {
  TerminalNodeData,
  WorkspaceState,
} from '@contexts/workspace/presentation/renderer/types'
import type { AgentHookInstallState, TerminalSessionStateSource } from '@shared/contracts/dto'
import { formatProcessExitNotice } from '@shared/terminal/localTerminalText'
import { truncateScrollback } from '@contexts/workspace/presentation/renderer/components/terminalNode/scrollback'
import { useScrollbackStore } from '@contexts/workspace/presentation/renderer/store/useScrollbackStore'
import { publishTerminalScrollback } from '@contexts/workspace/presentation/renderer/utils/persistence/terminalScrollbackPublication'
import {
  applyRuntimeObservation,
  createWorkerCapabilitiesReader,
} from '@contexts/workspace/presentation/renderer'
import { logRuntimeDiagnostics } from '@app/renderer/debug/runtimeDiagnostics'
import { getPtyEventHub } from '../utils/ptyEventHub'
import { useAppStore } from '../store/useAppStore'
import { isAgentTreatedNode } from '@contexts/workspace/presentation/renderer/utils/terminalAgentOverlay'
import { createLegacyAgentExitWriter } from './legacyAgentExitWriter'
import { createLegacyTerminalGeometryWriter } from './legacyTerminalGeometryWriter'
import { createTerminalAgentWatcherOwner } from '../utils/terminalAgentWatcherOwner'
import { createTerminalAgentOverlayReconciliationOwner } from '../utils/terminalAgentOverlayReconciliationOwner'
import {
  canObserveAgentRunState,
  projectAgentRuntimeObservation,
} from '@contexts/workspace/presentation/renderer/utils/agentRuntimeObservation'
import { reconcileTerminalAgentActivitySnapshots } from './usePtyWorkspaceRuntimeSync.terminalAgentActivity'
import { createApplyTerminalSessionMetadata } from './usePtyWorkspaceRuntimeSync.metadataProjection'
import { createTerminalAgentActivityApi } from '@contexts/terminal/presentation/renderer/terminalAgentActivityApi'
import { createTerminalAgentActivityBaselineOwner } from '@contexts/terminal/presentation/renderer/terminalAgentActivityBaselineOwner'
export { updateWorkspacesWithAgentMetadata } from './usePtyWorkspaceRuntimeSync.agentMetadata'

function updateWorkspacesWithAgentTreatedNodes(
  workspaces: readonly WorkspaceState[],
  {
    sessionId,
    updateNode,
  }: {
    sessionId: string
    updateNode: (node: Node<TerminalNodeData>) => Node<TerminalNodeData> | null
  },
): { nextWorkspaces: WorkspaceState[]; didChange: boolean } {
  let didChange = false

  const nextWorkspaces = workspaces.map(workspace => {
    let workspaceDidChange = false

    const nextNodes = workspace.nodes.map(node => {
      if (!isAgentTreatedNode(node) || node.data.sessionId !== sessionId) {
        return node
      }

      const updated = updateNode(node)
      if (!updated) {
        return node
      }

      workspaceDidChange = true
      return updated
    })

    if (!workspaceDidChange) {
      return workspace
    }

    didChange = true
    return { ...workspace, nodes: nextNodes }
  })

  return { nextWorkspaces, didChange }
}

export function updateWorkspacesWithAgentRunState({
  workspaces,
  sessionId,
  state,
  source = 'session_file',
  hookInstallState = null,
  degraded = false,
  agentRunState,
  observationUnavailable,
}: {
  workspaces: readonly WorkspaceState[]
  sessionId: string
  state: 'working' | 'waiting' | 'standby'
  source?: TerminalSessionStateSource
  hookInstallState?: AgentHookInstallState | null
  degraded?: boolean
  agentRunState?: AgentRunSnapshot
  observationUnavailable?: boolean
}): { nextWorkspaces: WorkspaceState[]; didChange: boolean; durableDidChange: boolean } {
  let durableDidChange = false
  const result = updateWorkspacesWithAgentTreatedNodes(workspaces, {
    sessionId,
    updateNode: node => {
      const projected = projectAgentRuntimeObservation(node.data, {
        state,
        source,
        hookInstallState,
        degraded,
        agentRunState,
        observationUnavailable,
      })
      if (!projected) {
        return null
      }
      durableDidChange ||= projected.durableDidChange
      return { ...node, data: projected.data }
    },
  })

  return { ...result, durableDidChange }
}

export function resolveInactiveTerminalNodeForSession({
  workspaces,
  activeWorkspaceId,
  sessionId,
}: {
  workspaces: WorkspaceState[]
  activeWorkspaceId: string | null
  sessionId: string
}): { nodeId: string; scrollback: string | null } | null {
  const normalizedSessionId = sessionId.trim()
  if (normalizedSessionId.length === 0) {
    return null
  }

  for (const workspace of workspaces) {
    if (workspace.id === activeWorkspaceId) {
      continue
    }

    const node = workspace.nodes.find(
      candidate =>
        candidate.data.kind === 'terminal' && candidate.data.sessionId === normalizedSessionId,
    )
    if (node?.data.kind !== 'terminal') {
      continue
    }

    return {
      nodeId: node.id,
      scrollback: node.data.scrollback,
    }
  }

  return null
}

export function appendInactiveTerminalScrollback({
  nodeId,
  sessionId,
  baseScrollback,
  chunk,
}: {
  nodeId: string
  sessionId: string
  baseScrollback: string | null
  chunk: string
}): void {
  if (chunk.length === 0) {
    return
  }

  const currentScrollback =
    useScrollbackStore.getState().scrollbackByNodeId[nodeId] ?? baseScrollback ?? ''
  const nextScrollback = truncateScrollback(`${currentScrollback}${chunk}`)

  useScrollbackStore.getState().setNodeScrollback(nodeId, nextScrollback)
  publishTerminalScrollback({ nodeId, sessionId, scrollback: nextScrollback })
}

export function usePtyWorkspaceRuntimeSync(): void {
  useEffect(() => {
    const invoke = window.opencoveApi.controlSurface?.invoke
    if (!invoke) {
      return undefined
    }

    const owner = createTerminalAgentWatcherOwner({
      invoke: request => invoke(request),
    })
    const ptyEventHub = getPtyEventHub()
    const sync = (): void => {
      const workspaces = useAppStore.getState().workspaces
      owner.sync(workspaces)
      const agentSessionIds = new Set<string>()
      for (const workspace of workspaces) {
        for (const node of workspace.nodes) {
          if (canObserveAgentRunState(node.data) && node.data.sessionId.trim().length > 0) {
            agentSessionIds.add(node.data.sessionId)
          }
        }
      }
      ptyEventHub.syncAgentRunStateSessions(agentSessionIds)
    }
    sync()
    const unsubscribe = useAppStore.subscribe(sync)

    return () => {
      unsubscribe()
      owner.dispose()
      ptyEventHub.syncAgentRunStateSessions(new Set())
    }
  }, [])

  useEffect(() => {
    const ptyEventHub = getPtyEventHub()
    let reconcilingActivitySnapshots = false
    const overlayReconciliationOwner = createTerminalAgentOverlayReconciliationOwner({
      source: window.opencoveApi.pty,
    })

    const appendInactiveTerminalChunk = (sessionId: string, chunk: string): void => {
      const { workspaces, activeWorkspaceId } = useAppStore.getState()
      const target = resolveInactiveTerminalNodeForSession({
        workspaces,
        activeWorkspaceId,
        sessionId,
      })
      if (!target) {
        return
      }

      appendInactiveTerminalScrollback({
        nodeId: target.nodeId,
        sessionId,
        baseScrollback: target.scrollback,
        chunk,
      })
    }

    const unsubscribeData = ptyEventHub.onData(event => {
      appendInactiveTerminalChunk(event.sessionId, event.data)
    })

    const unsubscribeState = ptyEventHub.onState(event => {
      applyRuntimeObservation(workspaces =>
        updateWorkspacesWithAgentRunState({
          workspaces,
          sessionId: event.sessionId,
          state: event.state,
          source: event.source,
          hookInstallState: event.hookInstallState,
          degraded: event.degraded,
          agentRunState: event.agentRunState,
          observationUnavailable: event.observationUnavailable,
        }),
      )
    })

    const applyMetadata = createApplyTerminalSessionMetadata()
    const activityBaselineOwner = createTerminalAgentActivityBaselineOwner({
      source: ptyEventHub,
      api: createTerminalAgentActivityApi(),
      applyMetadata,
    })

    const reconcileActivitySnapshots = (): void => {
      if (reconcilingActivitySnapshots) {
        return
      }
      reconcilingActivitySnapshots = true
      try {
        applyRuntimeObservation(workspaces =>
          reconcileTerminalAgentActivitySnapshots({
            workspaces,
            readLatestMetadata: activityBaselineOwner.getLatestMetadata,
          }),
        )
      } finally {
        reconcilingActivitySnapshots = false
      }
    }
    reconcileActivitySnapshots()
    const unsubscribeActivityReconciliation = useAppStore.subscribe(reconcileActivitySnapshots)

    // @compat terminal-geometry-renderer-writer
    const geometryWriter = createLegacyTerminalGeometryWriter({
      readCapabilities: createWorkerCapabilitiesReader(),
    })
    // The Worker records committed geometry; only a Worker that cannot gets the renderer's write.
    const reportGeometryWriteFailure = (error: unknown): void => {
      try {
        void Promise.resolve(
          logRuntimeDiagnostics({
            source: 'renderer-persistence',
            level: 'error',
            event: 'terminal-geometry-write-failed',
            message: 'Writing a terminal geometry from the renderer failed.',
            details: { error: error instanceof Error ? error.message : String(error) },
          }),
        ).catch(() => undefined)
      } catch {
        // Reporting must never raise into the PTY event hub.
      }
    }
    const unsubscribeGeometry = ptyEventHub.onGeometry(event => {
      try {
        void Promise.resolve(geometryWriter.onGeometry(event)).catch(reportGeometryWriteFailure)
      } catch (error) {
        reportGeometryWriteFailure(error)
      }
    })

    // @compat agent-exit-renderer-writer
    const exitWriter = createLegacyAgentExitWriter({
      readCapabilities: createWorkerCapabilitiesReader(),
    })
    const unsubscribeExit = ptyEventHub.onExit(event => {
      appendInactiveTerminalChunk(event.sessionId, formatProcessExitNotice(event.exitCode))

      // The Worker records the exit; only a Worker that cannot gets the renderer's write.
      void exitWriter.onExit(event)
    })

    return () => {
      unsubscribeData()
      unsubscribeState()
      activityBaselineOwner.dispose()
      unsubscribeActivityReconciliation()
      unsubscribeGeometry()
      unsubscribeExit()
      overlayReconciliationOwner.dispose()
    }
  }, [])
}
