import { useMemo } from 'react'
import { MarkerType, type Edge, type Node } from '@xyflow/react'
import { useTranslation } from '@app/renderer/i18n'
import type { TerminalNodeData } from '../../../types'
import { getNodeDisplaySize, type CollapsedIds } from '../../../utils/canvasCollapse'
import { useWorkspaceCollapse } from '../collapse/WorkspaceCollapseContext'
import { isAgentWorking } from '../helpers'

/** Neighbours lie 12px apart. In a gap that small a link is a bent hairline, and says nothing new. */
const MIN_LINK_GAP = 48

function areNeighbours(
  a: Node<TerminalNodeData>,
  b: Node<TerminalNodeData>,
  collapsedNodeIds: CollapsedIds,
): boolean {
  const sizeA = getNodeDisplaySize(a, collapsedNodeIds)
  const sizeB = getNodeDisplaySize(b, collapsedNodeIds)
  const gapX = Math.max(
    a.position.x - (b.position.x + sizeB.width),
    b.position.x - (a.position.x + sizeA.width),
    0,
  )
  const gapY = Math.max(
    a.position.y - (b.position.y + sizeB.height),
    b.position.y - (a.position.y + sizeA.height),
    0,
  )
  return Math.hypot(gapX, gapY) < MIN_LINK_GAP
}

export function resolveWorkspaceCanvasAgentEdges({
  nodes,
  collapsedNodeIds,
  formatRoleEdgeLabel,
}: {
  nodes: Node<TerminalNodeData>[]
  collapsedNodeIds: CollapsedIds
  formatRoleEdgeLabel: (roleName: string) => string
}): Edge[] {
  const nodeById = new Map(nodes.map(node => [node.id, node]))
  const taskEdges = nodes
    .filter(node => node.data.kind === 'task' && node.data.task?.linkedAgentNodeId)
    .flatMap(taskNode => {
      const linkedAgentNodeId = taskNode.data.task?.linkedAgentNodeId
      if (!linkedAgentNodeId) {
        return []
      }

      const linkedAgentNode = nodeById.get(linkedAgentNodeId)
      if (
        !linkedAgentNode ||
        linkedAgentNode.data.kind !== 'agent' ||
        areNeighbours(taskNode, linkedAgentNode, collapsedNodeIds)
      ) {
        return []
      }

      const isActive = isAgentWorking(linkedAgentNode.data.status)
      const edgeClassName = isActive
        ? 'workspace-task-agent-edge workspace-task-agent-edge--active'
        : 'workspace-task-agent-edge workspace-task-agent-edge--idle'
      const markerColor = isActive ? 'rgba(121, 197, 255, 0.95)' : 'rgba(130, 168, 214, 0.78)'

      return [
        {
          id: `task-link-${taskNode.id}-${linkedAgentNode.id}`,
          source: taskNode.id,
          target: linkedAgentNode.id,
          type: 'default',
          animated: isActive,
          className: edgeClassName,
          selectable: false,
          focusable: false,
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: markerColor,
            width: 22,
            height: 22,
          },
        },
      ]
    })

  const roleEdges = nodes
    .filter(node => node.data.kind === 'role' && node.data.role)
    .flatMap(roleNode => {
      const linkedAgentNodeId =
        roleNode.data.role?.linkedAgentNodeId ??
        roleNode.data.role?.runHistory.find(record => record.agentNodeId)?.agentNodeId ??
        null
      if (!linkedAgentNodeId) {
        return []
      }

      const linkedAgentNode = nodeById.get(linkedAgentNodeId)
      if (!linkedAgentNode || linkedAgentNode.data.kind !== 'agent') {
        return []
      }

      const isActive = isAgentWorking(linkedAgentNode.data.status)
      const edgeClassName = isActive
        ? 'workspace-role-agent-edge workspace-role-agent-edge--active'
        : 'workspace-role-agent-edge workspace-role-agent-edge--idle'
      const markerColor = isActive ? 'rgba(110, 216, 177, 0.95)' : 'rgba(120, 180, 160, 0.78)'
      const roleName = roleNode.data.role?.roleName ?? roleNode.data.title

      return [
        {
          id: `role-link-${roleNode.id}-${linkedAgentNode.id}`,
          source: roleNode.id,
          target: linkedAgentNode.id,
          type: 'default',
          animated: isActive,
          className: edgeClassName,
          selectable: false,
          focusable: false,
          label: formatRoleEdgeLabel(roleName),
          labelStyle: {
            fill: 'var(--cove-text)',
            fontSize: 11,
            fontWeight: 600,
          },
          labelBgPadding: [6, 4] as [number, number],
          labelBgBorderRadius: 5,
          labelBgStyle: {
            fill: 'var(--cove-surface-strong)',
            fillOpacity: 0.92,
            stroke: 'rgba(120, 180, 160, 0.35)',
          },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: markerColor,
            width: 22,
            height: 22,
          },
        },
      ]
    })

  return [...taskEdges, ...roleEdges]
}

export function useWorkspaceCanvasTaskAgentEdges(nodes: Node<TerminalNodeData>[]): Edge[] {
  const { t } = useTranslation()
  const { collapsedNodeIds } = useWorkspaceCollapse()

  return useMemo(() => {
    return resolveWorkspaceCanvasAgentEdges({
      nodes,
      collapsedNodeIds,
      formatRoleEdgeLabel: roleName => t('roleNode.edgeLabel', { role: roleName }),
    })
  }, [collapsedNodeIds, nodes, t])
}
