import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { ViewportPortal, type Node } from '@xyflow/react'
import { Button } from '@app/renderer/components/ui/Button'
import { useTranslation } from '@app/renderer/i18n'
import type { TerminalNodeData, WorkspaceSpaceRect, WorkspaceSpaceState } from '../../../types'
import { useCanvasSelection } from '../../../store/canvasStoreContext'
import { useWorktreeInfoByPath } from '../../../worktreeInfo/useWorktreeInfo'
import { NodeKindIcon } from '../../shared/NodeKindIcon'
import { resolveWorktreeRepoRootPath } from '../windows/spaceWorktree.shared'
import { useCanvasCommands } from '../canvasCommands.context'
import { resolveWorkspaceCanvasAnimationDuration } from '../helpers'
import type { SpaceVisual } from '../types'
import { SPACE_CARD_LEAVE_ZOOM } from '../view/canvasLod'
import { resolveSpaceBranchBadge } from '../view/spaceBranchBadge'
import { useWindowLod } from '../view/useCanvasLod'
import { usePressOrDrag } from '../view/usePressOrDrag'
import {
  normalizeComparablePath,
  resolveClosestWorktree,
  resolveSpaceMountIdsKey,
} from '../view/WorkspaceSpaceRegionsOverlay.helpers'
import { useSessionGlance, type GlanceRoom } from './agentGlance'
import { openAgentWindow } from './openAgentWindow'
import { SessionElapsed } from './SessionElapsed'
import { SessionMark, useSessionStatusLabel } from './SessionGlanceCard'
import { useAgentNameWords } from '../../../utils/useAgentNameWords'
import {
  buildSpaceCards,
  type PlanPlace,
  type SpaceCard,
  type SpaceCardAgent,
  type SpaceCardWindow,
} from './spaceCards'

const STATUS_ONLY: GlanceRoom = { lines: 0, reply: false }
/** Cards stay this long after the canvas comes closer, to fade out over the windows. */
const FADE_MS = 160

/** True while cards are shown, and for one fade after. */
function useLingering(shown: boolean): boolean {
  const [lingering, setLingering] = useState(shown)
  useEffect(() => {
    if (shown) {
      setLingering(true)
      return undefined
    }
    const timer = window.setTimeout(
      () => setLingering(false),
      resolveWorkspaceCanvasAnimationDuration(FADE_MS),
    )
    return () => window.clearTimeout(timer)
  }, [shown])
  return shown || lingering
}

function placeStyle({ left, top, width, height }: PlanPlace): React.CSSProperties {
  return {
    left: `${left * 100}%`,
    top: `${top * 100}%`,
    width: `${width * 100}%`,
    height: `${height * 100}%`,
  }
}

/** A window that has nothing to say from here: its kind, where there is room for the icon. */
const QuietBlock = React.memo(function QuietBlock({
  window,
}: {
  window: SpaceCardWindow
}): React.JSX.Element {
  const { data, place, dimmed } = window
  return (
    <span
      className="canvas-space-card__window"
      data-dimmed={dimmed || undefined}
      style={placeStyle(place)}
    >
      <NodeKindIcon
        kind={data.kind}
        pluginId={data.plugin?.pluginId}
        taskStatus={data.task?.status}
        className="canvas-space-card__kind"
      />
    </span>
  )
})

const AgentBlock = React.memo(function AgentBlock({
  agent,
  onOpen,
}: {
  agent: SpaceCardAgent
  onOpen: (event: React.MouseEvent, agentId: string) => void
}): React.JSX.Element {
  const glance = useSessionGlance(agent.id, agent.data, STATUS_ONLY)
  const label = useSessionStatusLabel(agent.data, glance)
  return (
    <Button
      variant="ghost"
      size="sm"
      className="canvas-space-card__agent"
      data-testid={`canvas-space-card-agent-${agent.id}`}
      data-state={glance.state}
      data-dimmed={agent.dimmed || undefined}
      aria-label={label ? `${agent.title}, ${label}` : agent.title}
      style={placeStyle(agent.place)}
      onClick={event => onOpen(event, agent.id)}
    >
      <span className="canvas-space-card__light">
        <span className="canvas-space-card__title">{agent.title}</span>
        {glance.state === 'idle' ? (
          <NodeKindIcon
            kind="agent"
            provider={agent.provider}
            className="canvas-space-card__kind"
          />
        ) : (
          <span className="canvas-space-card__state" aria-hidden="true">
            <SessionMark state={glance.state} />
            <SessionElapsed state={glance.state} since={glance.since} />
          </span>
        )}
      </span>
    </Button>
  )
})

function SpaceCardView({
  card,
  branch,
  selected,
}: {
  card: SpaceCard
  branch: string | null
  selected: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  const { selection, spaces } = useCanvasCommands()
  const press = usePressOrDrag()
  const { id } = card
  const isEmpty = card.windows.length + card.agents.length === 0
  // Going somewhere selects nothing: the pointer that went down took hold of the Space to drag it.
  const openSpace = (event: React.MouseEvent): void => {
    event.stopPropagation()
    if (press.isPress(event)) {
      selection.clear()
      spaces.focusInViewport(id, { minZoom: SPACE_CARD_LEAVE_ZOOM })
    }
  }
  const openAgent = useCallback(
    (event: React.MouseEvent, agentId: string) => {
      event.stopPropagation()
      if (press.isPress(event)) {
        selection.clear()
        openAgentWindow(agentId)
      }
    },
    [press, selection],
  )
  return (
    <div
      className="canvas-space-card nodrag nopan"
      role="group"
      aria-label={card.name}
      aria-description={
        card.counts.map(({ kind, count }) => t(`spaceCards.${kind}`, { count })).join(', ') ||
        undefined
      }
      data-testid={`canvas-space-card-${id}`}
      data-cove-label-color={card.labelColor ?? undefined}
      data-selected={selected || undefined}
      data-waiting={card.waiting || undefined}
      style={{
        transform: `translate(${card.rect.x}px, ${card.rect.y}px)`,
        width: card.rect.width,
        height: card.rect.height,
      }}
      onPointerDown={event => {
        press.start(event)
        spaces.dragHandlePointerDown(event, id, { mode: 'move' })
      }}
      onClick={openSpace}
      onContextMenu={event => {
        event.preventDefault()
        event.stopPropagation()
        spaces.openActionMenu(id, { x: event.clientX, y: event.clientY })
      }}
    >
      <div className="canvas-space-card__face">
        <div className="canvas-space-card__content" data-empty={isEmpty || undefined}>
          <div className="canvas-space-card__head">
            <Button
              variant="ghost"
              size="sm"
              className="canvas-space-card__name"
              data-testid={`canvas-space-card-open-${id}`}
              onClick={openSpace}
            >
              <span className="canvas-space-card__square" aria-hidden="true" />
              <span className="canvas-space-card__name-text">{card.name}</span>
            </Button>
            {branch ? <span className="canvas-space-card__branch">{branch}</span> : null}
          </div>
          {isEmpty ? null : (
            <div className="canvas-space-card__plan">
              {card.windows.map(window => (
                <QuietBlock key={window.id} window={window} />
              ))}
              {card.agents.map(agent => (
                <AgentBlock key={agent.id} agent={agent} onOpen={openAgent} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * From far away a window is a few pixels, so each Space is drawn as a district in its own place:
 * its name over the floor plan of its windows, where the agents are the lit ones. The card is the
 * Space at canvas scale and its face is laid out at screen scale; how much of it shows follows the
 * size on screen of the card and of each block in CSS alone, so zooming renders nothing. The card
 * takes the pointer: dragging moves the Space, pressing it flies in, pressing an agent flies to
 * that agent.
 */
export const WorkspaceSpaceCards = React.memo(function WorkspaceSpaceCards({
  canvasRef,
  workspacePath,
  spaceVisuals,
  spaces,
  nodes,
  spaceFramePreview,
}: {
  canvasRef: React.RefObject<HTMLDivElement | null>
  workspacePath: string
  spaceVisuals: SpaceVisual[]
  spaces: WorkspaceSpaceState[]
  nodes: Node<TerminalNodeData>[]
  spaceFramePreview: ReadonlyMap<string, WorkspaceSpaceRect> | null
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const shown = useWindowLod(canvasRef) === 'space'
  const drawn = useLingering(shown)
  const selectedSpaceIds = useCanvasSelection(state => state.spaceIds)
  const words = useAgentNameWords()
  const worktreeInfoByPath = useWorktreeInfoByPath({
    repoPath: workspacePath,
    mountIdsKey: useMemo(() => resolveSpaceMountIdsKey(spaceVisuals), [spaceVisuals]),
  })
  const cards = useMemo(
    () => (drawn ? buildSpaceCards(spaceVisuals, spaces, nodes, spaceFramePreview, words) : []),
    [drawn, nodes, spaceFramePreview, spaceVisuals, spaces, words],
  )
  if (!drawn) {
    return null
  }
  const worktrees = [...worktreeInfoByPath.values()]
  const rootPath = normalizeComparablePath(resolveWorktreeRepoRootPath(workspacePath, worktrees))
  const directoryBySpaceId = new Map(spaceVisuals.map(space => [space.id, space.directoryPath]))
  const branchOf = (spaceId: string): string | null => {
    const worktree = resolveClosestWorktree(worktrees, directoryBySpaceId.get(spaceId) ?? '')
    // The project's own branch says nothing about a Space.
    return worktree && normalizeComparablePath(worktree.path) !== rootPath
      ? (resolveSpaceBranchBadge(worktree, t)?.value ?? null)
      : null
  }
  return (
    <ViewportPortal>
      <div
        className="canvas-space-cards"
        data-testid="canvas-space-cards"
        data-leaving={shown ? undefined : true}
      >
        {cards.map(card => (
          <SpaceCardView
            key={card.id}
            card={card}
            branch={branchOf(card.id)}
            selected={selectedSpaceIds.includes(card.id)}
          />
        ))}
      </div>
    </ViewportPortal>
  )
})
