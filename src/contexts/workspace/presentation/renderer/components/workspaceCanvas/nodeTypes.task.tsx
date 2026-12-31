import type { ReactElement } from 'react'
import { useStore, type Node } from '@xyflow/react'
import { TaskNode } from '../TaskNode'
import { resolveTaskExecutionContext } from '@contexts/session/application/resolveTaskExecutionContext'
import type { RootCanvasDirectory } from '@contexts/space/application'
import type { TerminalNodeData } from '../../types'
import { useCanvasDocument } from '../../store/canvasStoreContext'
import { useRootCanvasDirectory } from '../../store/useProjectMountsStore'
import type { WorkspaceDocument } from '../../store/workspaceDocument'
import type { LabelColor } from '@shared/types/labelColor'
import { resolveAgentPresentation } from '../../utils/agentPresentation'
import { resolveAgentDisplayTitle } from '../../utils/agentTitle'
import { useCanvasNodeCommands } from './nodeTypes.context'

function resolveTaskWorkingDirectory(
  spaces: WorkspaceDocument['spaces'],
  taskNodeId: string,
  rootDirectory: RootCanvasDirectory | null,
): string | null {
  return (
    resolveTaskExecutionContext({ spaces, taskNodeId, rootDirectory })?.workingDirectory ?? null
  )
}

const selectTaskWorkingDirectory = (
  document: WorkspaceDocument,
  taskNodeId: string,
  rootDirectory: RootCanvasDirectory | null,
) => resolveTaskWorkingDirectory(document.spaces, taskNodeId, rootDirectory)

export function WorkspaceCanvasTaskNodeType({
  data,
  id,
  nodePosition,
  workspacePath,
}: {
  data: TerminalNodeData
  id: string
  nodePosition: { x: number; y: number }
  workspacePath: string
}): ReactElement | null {
  // The directory this window resolves to, subscribed: a Space write that moves it renders the
  // window, and one that leaves it alone does not.
  const rootDirectory = useRootCanvasDirectory(workspacePath)
  const currentDirectory = useCanvasDocument(selectTaskWorkingDirectory, id, rootDirectory)
  const commands = useCanvasNodeCommands()
  const windowCommands = commands.window
  const taskCommands = commands.task
  const linkedAgentNodeId = data.task?.linkedAgentNodeId ?? null
  const labelColor =
    (data as TerminalNodeData & { effectiveLabelColor?: LabelColor | null }).effectiveLabelColor ??
    null

  const linkedAgentNode = useStore(storeState => {
    if (!linkedAgentNodeId) {
      return null
    }

    const state = storeState as unknown as {
      nodeLookup?: { get?: unknown }
      nodeInternals?: { get?: unknown }
      nodes?: Array<Node<TerminalNodeData>>
    }

    const lookup = state.nodeLookup ?? state.nodeInternals
    if (lookup && typeof lookup.get === 'function') {
      return (lookup as Map<string, Node<TerminalNodeData>>).get(linkedAgentNodeId) ?? null
    }

    return state.nodes?.find(node => node.id === linkedAgentNodeId) ?? null
  })

  if (!data.task) {
    return null
  }

  const linkedAgentSummary =
    linkedAgentNode && linkedAgentNode.data.kind === 'agent' && linkedAgentNode.data.agent
      ? {
          nodeId: linkedAgentNode.id,
          title: resolveAgentDisplayTitle({
            provider: linkedAgentNode.data.agent.provider,
            linkedTaskTitle: data.title,
            fallbackTitle: linkedAgentNode.data.title,
            preferFallbackTitle: linkedAgentNode.data.titlePinnedByUser === true,
          }),
          provider: linkedAgentNode.data.agent.provider,
          // The live state its own window shows: the stored one never says that the Agent waits.
          status: resolveAgentPresentation(linkedAgentNode.data).status,
          startedAt: linkedAgentNode.data.startedAt,
        }
      : null

  return (
    <TaskNode
      title={data.title}
      requirement={data.task.requirement}
      status={data.task.status}
      priority={data.task.priority}
      tags={data.task.tags}
      isEnriching={data.task.isEnriching === true}
      lastError={data.lastError}
      linkedAgentNode={linkedAgentSummary}
      agentSessions={data.task.agentSessions ?? []}
      currentDirectory={currentDirectory}
      labelColor={labelColor}
      position={nodePosition}
      width={data.width}
      height={data.height}
      onClose={() => {
        windowCommands.requestDelete([id])
      }}
      onOpenEditor={() => {
        taskCommands.openEditor(id)
      }}
      onQuickTitleSave={title => {
        taskCommands.updateTitle(id, title)
      }}
      onQuickRequirementSave={requirement => {
        taskCommands.updateRequirement(id, requirement)
      }}
      onRunAgent={() => {
        void taskCommands.runAgent(id)
      }}
      onResize={frame => windowCommands.resize(id, frame)}
      onStatusChange={status => {
        taskCommands.updateStatus(id, status)
      }}
      onResumeAgentSession={recordId => {
        void taskCommands.resumeAgentSession(id, recordId)
      }}
      onRemoveAgentSessionRecord={recordId => {
        taskCommands.removeAgentSessionRecord(id, recordId)
      }}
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
