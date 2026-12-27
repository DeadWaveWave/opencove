import { useMemo, useState, type ReactElement } from 'react'
import { useStore } from '@xyflow/react'
import { useAppState } from '@app/renderer/appStatePort/appStatePort'
import {
  normalizeSelectableAgentProviderOrder,
  resolveSelectableAgentProvider,
  type AgentProvider,
} from '@contexts/settings/domain/agentSettings'
import { RoleNode } from '../RoleNode'
import type { TerminalNodeData } from '../../types'
import { useNodePosition } from './nodePosition'
import { useCanvasNodeCommands } from './nodeTypes.context'

export function WorkspaceCanvasRoleNodeType({
  data,
  id,
  agentProviderOrder,
  defaultProvider,
}: {
  data: TerminalNodeData
  id: string
  agentProviderOrder: AgentProvider[]
  defaultProvider: AgentProvider
}): ReactElement | null {
  const nodePosition = useNodePosition(id)
  const commands = useCanvasNodeCommands()
  const windowCommands = commands.window
  const roleCommands = commands.role
  const roleId = data.role?.roleId ?? null
  // One run at a time from a window: Run waits for its agent to start (or fail) first.
  const [isLaunching, setIsLaunching] = useState(false)
  // Run reads the roles of the canvas's project, so "deleted" means missing there; another
  // project's copy of the role does not make this window runnable.
  const isDefinitionMissing = useAppState(state => {
    if (roleId === null) {
      return false
    }
    const rolesByWorkspaceId = state.agentSettings.projectRolesByWorkspaceId
    const candidates = state.activeWorkspaceId
      ? [rolesByWorkspaceId[state.activeWorkspaceId] ?? []]
      : Object.values(rolesByWorkspaceId)
    return !candidates.some(roles => roles.some(role => role.id === roleId))
  })
  // A string, so the window renders again only when the set of open agent windows changes.
  const liveAgentNodeIdsKey = useStore(state => {
    const lookup = (state as unknown as { nodeLookup?: Map<string, unknown> }).nodeLookup
    return (data.role?.runHistory ?? [])
      .map(record => record.agentNodeId)
      .filter((agentNodeId): agentNodeId is string =>
        Boolean(agentNodeId && lookup?.has(agentNodeId)),
      )
      .join('\n')
  })
  const liveAgentNodeIds = useMemo(
    () => new Set(liveAgentNodeIdsKey.length > 0 ? liveAgentNodeIdsKey.split('\n') : []),
    [liveAgentNodeIdsKey],
  )

  if (!data.role) {
    return null
  }

  const selectedProvider = resolveSelectableAgentProvider(
    data.role.selectedProvider ?? defaultProvider,
  )
  const providerOptions = normalizeSelectableAgentProviderOrder(agentProviderOrder)

  return (
    <RoleNode
      title={data.title}
      role={data.role}
      position={nodePosition}
      width={data.width}
      height={data.height}
      providerOptions={providerOptions}
      selectedProvider={selectedProvider}
      lastError={data.lastError}
      isDefinitionMissing={isDefinitionMissing}
      liveAgentNodeIds={liveAgentNodeIds}
      onClose={() => {
        windowCommands.requestDelete([id])
      }}
      onProviderChange={provider => {
        roleCommands.updateProvider(id, provider)
      }}
      onInputSave={input => {
        roleCommands.updateInput(id, input)
      }}
      isLaunching={isLaunching}
      onRun={input => {
        setIsLaunching(true)
        void roleCommands.run(id, input).finally(() => setIsLaunching(false))
      }}
      onLocateAgent={agentNodeId => {
        windowCommands.reveal(agentNodeId)
      }}
      onRestoreDefinition={() => {
        roleCommands.restoreDefinition(id)
      }}
      onResize={frame => windowCommands.resize(id, frame)}
      onInteractionStart={options => {
        if (options?.selectNode !== false) {
          if (options?.shiftKey === true) {
            windowCommands.select(id, { toggle: true })
            return
          }

          windowCommands.select(id)
        }

        if (options?.normalizeViewport === false) {
          return
        }

        windowCommands.focusForInteraction(id)
      }}
    />
  )
}
