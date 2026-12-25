import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { ViewportPortal, type Node } from '@xyflow/react'
import { Button } from '@app/renderer/components/ui/Button'
import { GitMergeIcon, GitPullRequestIcon } from '@app/renderer/components/ui/pixelIcons'
import { useTranslation, type TranslateFn } from '@app/renderer/i18n'
import type { TerminalNodeData, WorkspaceSpaceRect, WorkspaceSpaceState } from '../../../types'
import { useCanvasSelection } from '../../../store/canvasStoreContext'
import { useWorktreeInfoByPath } from '../../../worktreeInfo/useWorktreeInfo'
import { NodeKindIcon } from '../../shared/NodeKindIcon'
import { AgentPicture } from '../agentPicture/AgentPicture'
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
import { planSegments } from './agentActivity'
import { useSessionGlance, type GlanceRoom, type SessionGlance } from './agentGlance'
import { keepWordsWhole } from './glanceText'
import { openAgentWindow } from './openAgentWindow'
import { SessionElapsed } from './SessionElapsed'
import { SESSION_STATE_KEYS, SessionMark, useSessionStatusLabel } from './SessionGlanceCard'
import { useSpaceFacts, type SpaceFacts } from './spaceFacts'
import { useWindowName } from './windowName'
import { useAgentNameWords } from '../../../utils/useAgentNameWords'
import {
  buildSpaceCards,
  countSignals,
  describeCount,
  type SpaceCard,
  type SpaceCardWindow,
} from './spaceCards'

/** What it asks for, plans and does is read from the screen; the lines themselves have no room. */
const ROW_ROOM: GlanceRoom = { lines: 1, reply: false }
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

interface RowLine {
  text: string
  isCode: boolean
}

function lineOf(text: string | null | undefined, isCode = false): RowLine[] {
  const line = text?.trim()
  return line ? [{ text: line, isCode }] : []
}

/** What it did last, and what came out of it. */
function lastAction(activity: SessionGlance['activity']): RowLine[] {
  const action = activity?.actions[0]
  if (!action) {
    return []
  }
  const { kind, text, change, result } = action
  const outcome = change ? `+${change.added} −${change.removed}` : result
  return lineOf(outcome ? `${text} · ${outcome}` : text, kind !== 'delegate')
}

/**
 * What a row says under the name, what matters most first: what it needs, what broke, the step it
 * is at, or what it came to. As many of these show as the row has room for.
 */
function readRowLines(
  { state, need, activity }: SessionGlance,
  { lastError }: TerminalNodeData,
): RowLine[] {
  const said = activity?.said.slice(0, 2).flatMap(text => lineOf(text)) ?? []
  switch (state) {
    case 'waiting': {
      const [asked, ...why] = need?.text?.split('\n') ?? []
      return [...lineOf(asked, need?.reason === 'permission'), ...lineOf(why.join(' ')), ...said]
    }
    case 'failed':
      return [...lineOf(lastError?.split('\n', 1)[0]), ...lastAction(activity)]
    case 'working': {
      const step = activity?.plan?.find(({ state: progress }) => progress === 'current')
      return [...lineOf(step?.text), ...lastAction(activity), ...said]
    }
    default:
      return said
  }
}

/** One agent: its picture, its name, how long it has been in its state, and what it is about. */
const AgentRow = React.memo(function AgentRow({
  agent,
  places,
  onOpen,
}: {
  agent: SpaceCardWindow
  /** The card has to have as many places to list it. */
  places: number
  onOpen: (event: React.MouseEvent, agentId: string) => void
}): React.JSX.Element {
  const glance = useSessionGlance(agent.id, agent.data, ROW_ROOM)
  const label = useSessionStatusLabel(agent.data, glance)
  const { state, activity } = glance
  const plan = state === 'working' ? (activity?.plan ?? null) : null
  const known = readRowLines(glance, agent.data)
  const lines = known.length > 0 ? known : lineOf(label)
  return (
    <Button
      variant="ghost"
      size="sm"
      className="canvas-space-card__agent"
      data-testid={`canvas-space-card-agent-${agent.id}`}
      data-state={state}
      data-places={places}
      data-dimmed={agent.dimmed || undefined}
      aria-label={label ? `${agent.title}, ${label}` : agent.title}
      onClick={event => onOpen(event, agent.id)}
    >
      <AgentPicture className="canvas-space-card__picture" agentId={agent.id} state={state} />
      <span className="canvas-space-card__about">
        <span className="canvas-space-card__who">
          <span className="canvas-space-card__title">{agent.title}</span>
          <span className="canvas-space-card__state" aria-hidden="true">
            <SessionMark state={state} />
            <SessionElapsed state={state} since={glance.since} />
          </span>
        </span>
        <span className="canvas-space-card__lines">
          <span className="canvas-space-card__text">
            {lines.map(({ text, isCode }, index) => (
              <span
                // Neither a line nor a step has a name of its own but its place.
                // eslint-disable-next-line react/no-array-index-key
                key={index}
                className="canvas-space-card__line"
                data-code={isCode || undefined}
              >
                {keepWordsWhole(text)}
              </span>
            ))}
          </span>
        </span>
        {plan ? (
          <span className="canvas-space-card__steps" aria-hidden="true">
            {planSegments(plan).map((step, index) => (
              // eslint-disable-next-line react/no-array-index-key
              <i key={index} data-step={step} />
            ))}
          </span>
        ) : null}
      </span>
    </Button>
  )
})

/** How many agents signal what; a lone one needs no number. */
function Signals({
  agents,
  className,
}: {
  agents: readonly SpaceCardWindow[]
  className: string
}): React.JSX.Element {
  return (
    <span className={className} aria-hidden="true">
      {countSignals(agents).map(({ signal, count }) => (
        <span key={signal} className="canvas-space-card__signal" data-state={signal}>
          <SessionMark state={signal} />
          {count > 1 ? count : null}
        </span>
      ))}
    </span>
  )
}

/** The agents without a row: how many, and what they signal. */
function More({
  agents,
  places,
}: {
  agents: readonly SpaceCardWindow[]
  /** On a card with as many places; in the head of a card, where none of its places is free. */
  places?: number
}): React.JSX.Element {
  return (
    <span className="canvas-space-card__more" data-places={places} aria-hidden="true">
      <b>+{agents.length}</b>
      <Signals agents={agents} className="canvas-space-card__more-signals" />
    </span>
  )
}

/** How many places for agents a card may have; the style sheet gives it one of these by its size. */
const PLACES = [1, 2, 3, 4, 6]

/** Where there are more agents than places, the last place tells of the others. */
const countRows = (total: number, places: number): number =>
  total <= places ? total : Math.max(1, places - 1)

function AgentRows({
  agents,
  onOpen,
}: {
  agents: readonly SpaceCardWindow[]
  onOpen: (event: React.MouseEvent, agentId: string) => void
}): React.JSX.Element {
  const total = agents.length
  const most = PLACES.at(-1) ?? 1
  return (
    <div className="canvas-space-card__agents" data-count={Math.min(total, most + 1)}>
      {agents.slice(0, countRows(total, most)).map((agent, index) => (
        <AgentRow
          key={agent.id}
          agent={agent}
          places={PLACES.find(places => index < countRows(total, places)) ?? most}
          onOpen={onOpen}
        />
      ))}
      {PLACES.filter(places => total > places).map(places => (
        <More key={places} places={places} agents={agents.slice(countRows(total, places))} />
      ))}
    </div>
  )
}

/** As many names as the tallest card has lines for. */
const MAX_NAMES = 14

function WindowName({ window }: { window: SpaceCardWindow }): React.JSX.Element {
  const { data, dimmed } = window
  return (
    <span className="canvas-space-card__window" data-dimmed={dimmed || undefined}>
      <NodeKindIcon
        kind={data.kind}
        pluginId={data.plugin?.pluginId}
        taskStatus={data.task?.status}
      />
      <span>{useWindowName(window)}</span>
    </span>
  )
}

/** The other windows by name, in what room the agents leave. */
function WindowNames({ windows }: { windows: readonly SpaceCardWindow[] }): React.JSX.Element {
  return (
    <div className="canvas-space-card__windows" aria-hidden="true">
      {windows.slice(0, MAX_NAMES).map(window => (
        <WindowName key={window.id} window={window} />
      ))}
    </div>
  )
}

/** What the last output of a terminal comes down to, as short as the program says it. */
const TerminalWord = React.memo(function TerminalWord({
  id,
  data,
}: Pick<SpaceCardWindow, 'id' | 'data'>): React.JSX.Element | null {
  const { stat } = useSessionGlance(id, data, ROW_ROOM)
  return stat ? (
    <span className="canvas-space-card__word" data-tone={stat.tone ?? undefined}>
      {stat.text}
    </span>
  ) : null
})

/** What else lies in the Space: how many windows of each kind, and what its terminals came to. */
function Rest({ card, tasks }: { card: SpaceCard; tasks: SpaceFacts['tasks'] }): React.JSX.Element {
  return (
    <div className="canvas-space-card__rest" aria-hidden="true">
      {card.counts.map(count => {
        const { text, toReview } = describeCount(count, tasks)
        return (
          <React.Fragment key={count.kind}>
            <span className="canvas-space-card__count">
              <NodeKindIcon kind={count.kind} />
              {text}
            </span>
            {toReview > 0 ? (
              <span className="canvas-space-card__count">
                <NodeKindIcon kind={count.kind} taskStatus="ai_done" />
                {toReview}
              </span>
            ) : null}
          </React.Fragment>
        )
      })}
      {card.terminals.map(({ id, data }) => (
        <TerminalWord key={id} id={id} data={data} />
      ))}
    </div>
  )
}

function PullRequest({
  number,
  state,
}: {
  number: number
  state: NonNullable<SpaceFacts['pullRequest']>['state']
}): React.JSX.Element {
  const Icon = state === 'merged' ? GitMergeIcon : GitPullRequestIcon
  return (
    <span className="canvas-space-card__pull-request">
      <Icon size={12} />
      {`#${number}`}
    </span>
  )
}

/** All a card can show, in words: a small one leaves out agents and what they signal. */
function describeSpace({ agents, counts }: SpaceCard, t: TranslateFn): string {
  return [
    ...(agents.length > 0 ? [t('spaceCards.agent', { count: agents.length })] : []),
    ...countSignals(agents).map(
      ({ signal, count }) => `${t(SESSION_STATE_KEYS[signal])}: ${count}`,
    ),
    ...counts.map(({ kind, count }) => t(`spaceCards.${kind}`, { count })),
  ].join(', ')
}

export function SpaceCardView({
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
  const facts = useSpaceFacts(card, branch)
  const { id, agents, counts } = card
  const { changedFiles, pullRequest } = facts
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
      aria-description={describeSpace(card, t) || undefined}
      data-testid={`canvas-space-card-${id}`}
      data-cove-label-color={card.labelColor ?? undefined}
      data-selected={selected || undefined}
      data-state={card.state}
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
        <div className="canvas-space-card__mat">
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
            <Signals agents={agents} className="canvas-space-card__signals" />
            {agents.length > 1 ? <More agents={agents.slice(1)} /> : null}
            {pullRequest ? (
              <PullRequest number={pullRequest.number} state={pullRequest.state} />
            ) : null}
          </div>
          {facts.branch || changedFiles ? (
            <div className="canvas-space-card__repo">
              {facts.branch ? (
                <span className="canvas-space-card__branch">{facts.branch}</span>
              ) : null}
              {changedFiles ? (
                <span className="canvas-space-card__changes">
                  {t('worktree.changedFiles', { count: changedFiles })}
                </span>
              ) : null}
            </div>
          ) : null}
          {agents.length > 0 ? <AgentRows agents={agents} onOpen={openAgent} /> : null}
          <WindowNames windows={card.windows} />
          {counts.length > 0 ? <Rest card={card} tasks={facts.tasks} /> : null}
        </div>
      </div>
    </div>
  )
}

/**
 * From far away a window is a few pixels, so each Space is one card in its own place: its name and
 * branch, a row for each agent, and what else lies in it. The card is the Space at canvas scale and
 * its face is laid out at screen scale; how much of it shows follows its size on screen in CSS
 * alone, so zooming renders nothing. The card takes the pointer: dragging moves the Space, pressing
 * it flies in, pressing an agent flies to that agent.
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
