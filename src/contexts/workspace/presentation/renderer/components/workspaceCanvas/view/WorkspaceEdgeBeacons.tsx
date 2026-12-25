import React, { memo, useMemo } from 'react'
import { ArrowRightIcon, PauseIcon } from '@app/renderer/components/ui/pixelIcons'
import { useStore, type Node, type ReactFlowState } from '@xyflow/react'
import { Button } from '@app/renderer/components/ui/Button'
import { useTranslation } from '@app/renderer/i18n'
import type { TerminalNodeData } from '../../../types'
import { agentAttentionLabelKey } from '../../../utils/agentAttentionLabel'
import { resolveAgentPresentation } from '../../../utils/agentPresentation'
import { openAgentWindow } from '../glance/openAgentWindow'
import { EDGE_BEACON_SIZE, resolveEdgeBeacons, type EdgeBeaconSide } from './edgeBeacons'
import { useAgentNameWords } from '../../../utils/useAgentNameWords'
import { windowTileTitle } from './farTiles'
import { useFloatingControlRects } from './useFloatingControlRects'

const ARROW_ROTATION: Record<EdgeBeaconSide, number> = { right: 0, bottom: 90, left: 180, top: -90 }

/** A beacon hugs its edge: only its inner end moves with the length of its title. */
function beaconStyle({ x, y, side }: { x: number; y: number; side: EdgeBeaconSide }) {
  const half = EDGE_BEACON_SIZE.width / 2
  return {
    left: side === 'left' ? x - half : side === 'right' ? x + half : x,
    top: y,
    maxWidth: EDGE_BEACON_SIZE.width,
  }
}

type View = { x: number; y: number; zoom: number; width: number; height: number }

function sameView(left: View | null, right: View | null): boolean {
  return (
    left === right ||
    (left !== null &&
      right !== null &&
      left.x === right.x &&
      left.y === right.y &&
      left.zoom === right.zoom &&
      left.width === right.width &&
      left.height === right.height)
  )
}

/**
 * Viewport edge beacons (Tide EdgeBeacon): a titled button for each window waiting for you that
 * is out of view, three at most and the rest as "+N"; a click opens it. Derived from agent
 * state and the viewport, never stored. With no waiting windows it does not follow the view.
 */
export const WorkspaceEdgeBeacons = memo(function WorkspaceEdgeBeacons({
  nodes,
  canvasRef,
}: {
  canvasRef: React.RefObject<HTMLDivElement | null>
  nodes: Node<TerminalNodeData>[]
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const words = useAgentNameWords()
  const waiting = useMemo(
    () =>
      nodes.flatMap(node => {
        const { status, observation } = resolveAgentPresentation(node.data)
        return status === 'waiting'
          ? [
              {
                node,
                title: windowTileTitle(nodes, node, words) || t('sidebar.fallbackAgentLabel'),
                reason: t(agentAttentionLabelKey({ blockedReason: observation?.blockedReason })),
              },
            ]
          : []
      }),
    [nodes, t, words],
  )
  const hasWaiting = waiting.length > 0
  const occupied = useFloatingControlRects(canvasRef, hasWaiting)
  const view = useStore(
    (state: ReactFlowState) =>
      hasWaiting
        ? {
            x: state.transform[0],
            y: state.transform[1],
            zoom: state.transform[2],
            width: state.width,
            height: state.height,
          }
        : null,
    sameView,
  )
  if (!view || view.width <= 0 || view.height <= 0) {
    return null
  }
  const reasonById = new Map(waiting.map(({ node, reason }) => [node.id, reason]))
  const { beacons, overflow } = resolveEdgeBeacons(
    waiting.map(({ node, title }) => ({
      id: node.id,
      title,
      rect: {
        x: node.position.x * view.zoom + view.x,
        y: node.position.y * view.zoom + view.y,
        width: (node.measured?.width ?? node.width ?? node.data.width) * view.zoom,
        height: (node.measured?.height ?? node.height ?? node.data.height) * view.zoom,
      },
    })),
    view,
    occupied,
  )
  if (beacons.length === 0 && !overflow) {
    return null
  }
  return (
    <div className="workspace-edge-beacons" role="group" aria-label={t('edgeBeacons.label')}>
      {beacons.map(beacon => (
        <Button
          key={beacon.id}
          variant="ghost"
          size="sm"
          className="workspace-edge-beacon nodrag nopan"
          data-testid={`workspace-edge-beacon-${beacon.id}`}
          data-side={beacon.side}
          style={beaconStyle(beacon)}
          aria-label={t('edgeBeacons.go', {
            title: beacon.title,
            status: reasonById.get(beacon.id),
          })}
          onClick={() => openAgentWindow(beacon.id)}
        >
          <PauseIcon className="workspace-edge-beacon__mark" />
          <span className="workspace-edge-beacon__title">{beacon.title}</span>
          <span className="workspace-edge-beacon__status">{reasonById.get(beacon.id)}</span>
          <ArrowRightIcon
            className="workspace-edge-beacon__arrow"
            style={{ transform: `rotate(${ARROW_ROTATION[beacon.side]}deg)` }}
          />
        </Button>
      ))}
      {overflow ? (
        <Button
          variant="ghost"
          size="sm"
          className="workspace-edge-beacon workspace-edge-beacon--more nodrag nopan"
          data-testid="workspace-edge-beacon-more"
          data-side={overflow.side}
          style={beaconStyle(overflow)}
          aria-label={t('edgeBeacons.goMore', { count: overflow.count })}
          onClick={() => openAgentWindow(overflow.ids[0]!)}
        >
          {t('edgeBeacons.more', { count: overflow.count })}
        </Button>
      ) : null}
    </div>
  )
})
