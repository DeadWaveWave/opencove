import { Fragment, useRef, type JSX } from 'react'
import { IconButton } from '@app/renderer/components/ui/IconButton'
import { useTranslation } from '@app/renderer/i18n'
import { useAppState } from '@app/renderer/appStatePort/appStatePort'
import type { TerminalNodeData } from '../../../types'
import { resolveAgentPresentation } from '../../../utils/agentPresentation'
import { getCollapsedNodeSize } from '../../../utils/canvasCollapse'
import { useDocumentDirty } from '../../../store/useDocumentDirtyStore'
import { useWebsiteWindowStore } from '../../../store/useWebsiteWindowStore'
import { useWorkspaceCollapse } from './WorkspaceCollapseContext'
import { useCollapsedTerminalActivity } from './useCollapsedTerminalActivity'
import { useCompactThemeMotion } from './useCompactThemeMotion'
import { CardGlyph } from './card/CardGlyph'
import { resolveCardContent, type CardContent } from './card/cardContent'
import { useCardImageColors } from './card/cardImageColors'
import { CARD_MOTION_LOOP_MS, resolvePileMood } from './card/cardMosaic'
import { useCardPalette } from './card/cardPalette'
import { usePileImage } from './card/cardPileImage'
import { useCardMotion } from './card/useCardMotion'

/** Pixel icons for the card toolbar, on the 12px grid of the window chrome. */
const TOOL_PATHS = {
  expand: 'M7 1h4v4h-1v-2h-1v1h-1v1h-1v-1h1v-1h1v-1h-2zM4 7h1v1h-1v1h-1v1h2v1h-4v-4h1v2h1v-1h1z',
  more: 'M1 5h2v2h-2zM5 5h2v2h-2zM9 5h2v2h-2z',
  close:
    'M2 2h2v1h1v1h2v-1h1v-1h2v2h-1v1h-1v2h1v1h1v2h-2v-1h-1v-1h-2v1h-1v1h-2v-2h1v-1h1v-2h-1v-1h-1z',
} as const

function ToolIcon({ name }: { name: keyof typeof TOOL_PATHS }): JSX.Element {
  return (
    <svg
      viewBox="0 0 12 12"
      width="13"
      height="13"
      shapeRendering="crispEdges"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d={TOOL_PATHS[name]} />
    </svg>
  )
}

function CardMeta({ content }: { content: CardContent }): JSX.Element | null {
  const parts: Array<{ key: string; node: JSX.Element }> = []
  if (content.status) {
    parts.push({
      key: 'status',
      node: (
        <span className="cove-collapsed-card__status" data-card-status={content.status.state}>
          <i aria-hidden="true" />
          {content.status.label}
        </span>
      ),
    })
  }
  for (const fact of content.facts) {
    parts.push({
      key: `fact:${fact}`,
      node: (
        <span className="cove-collapsed-card__fact">
          {parts.length === 0 && content.favicon ? (
            <span className="cove-collapsed-card__favicon" aria-hidden="true">
              {content.favicon.url ? (
                <img src={content.favicon.url} alt="" draggable={false} />
              ) : (
                content.favicon.letter
              )}
            </span>
          ) : null}
          {fact}
        </span>
      ),
    })
  }
  if (parts.length === 0) {
    return null
  }
  return (
    <span className="cove-collapsed-card__meta">
      {parts.map(({ key, node }, index) => (
        <Fragment key={key}>
          {index > 0 ? (
            <b className="cove-collapsed-card__sep" aria-hidden="true">
              ·
            </b>
          ) : null}
          {node}
        </Fragment>
      ))}
    </span>
  )
}

/**
 * A collapsed window: a card holding a piece of the pixel wall at its right end, around the
 * kind's glyph, with the window's name, one line of context and its state on the left. Click
 * expands it back into the window; the window stays mounted underneath.
 */
export function CollapsedCard({
  id,
  data,
  onExpand,
  onToggleSelection,
  onContextMenu,
  onClose,
  active = true,
}: {
  id: string
  data: TerminalNodeData
  onExpand: () => void
  onToggleSelection?: () => void
  onContextMenu?: (point: { x: number; y: number }) => void
  onClose?: () => void
  active?: boolean
}) {
  const { t } = useTranslation()
  const collapse = useWorkspaceCollapse()
  const kindColors = useAppState(state => state.agentSettings.windowKindColorsEnabled)
  const animated = useAppState(state => state.agentSettings.agentWorkingPixelEffectEnabled)
  const documentDirty = useDocumentDirty(id)
  const websiteTitle = useWebsiteWindowStore(state => state.runtimeByNodeId[id]?.title ?? null)
  const websiteFavicon = useWebsiteWindowStore(
    state => state.runtimeByNodeId[id]?.faviconUrl ?? null,
  )
  const websiteLoading = useWebsiteWindowStore(
    state => state.runtimeByNodeId[id]?.isLoading === true,
  )
  const content = resolveCardContent({
    id,
    data,
    nodes: collapse.nodes,
    // Only a website window has a runtime entry in the website store.
    website: { title: websiteTitle, faviconUrl: websiteFavicon, isLoading: websiteLoading },
    documentDirty,
    kindColors,
    t,
  })
  const presentation = resolveAgentPresentation(data)
  const unavailable =
    presentation.observation?.degraded === true ||
    content.status?.state === 'restoring' ||
    data.status === 'restoring' ||
    Boolean(data.runtimeSessionBinding)
  const slotRef = useRef<HTMLSpanElement>(null)
  const pileMotion = useCompactThemeMotion(
    slotRef,
    id,
    active && animated && !unavailable && content.motion !== null,
    content.motion !== null && content.motion !== 'stream',
  )
  useCollapsedTerminalActivity(data.sessionId, pileMotion.allowed && content.outputGated, slotRef)
  const palette = useCardPalette()
  // Only an image window carries image data.
  const image = useCardImageColors(data.image ?? null)
  const mood = resolvePileMood({
    quiet: content.quiet,
    task: content.thinPile,
    failed: content.tone === 'failed',
  })
  const pile = usePileImage({ seed: id, mood, tone: content.tone, palette, image })
  const motion = pileMotion.pixel ? content.motion : null
  const motionCanvas = useRef<HTMLCanvasElement>(null)
  useCardMotion({
    canvas: motionCanvas,
    gate: content.outputGated ? slotRef : null,
    seed: id,
    mood,
    motion,
    tone: content.tone,
    palette,
    image,
    loopMs: pileMotion.durationMs ?? CARD_MOTION_LOOP_MS,
  })
  const pointerStart = useRef<{ x: number; y: number } | null>(null)
  const label = `${t('canvasCollapse.expandWindow')}: ${content.title}`
  const openMenuAt = (element: Element) => {
    const rect = element.getBoundingClientRect()
    onContextMenu?.({ x: rect.left + rect.width / 2, y: rect.bottom })
  }

  return (
    <div
      className="cove-collapsed-card"
      data-cove-part="compact-window"
      style={{ ...getCollapsedNodeSize(), ...pileMotion.style }}
      data-testid={`collapsed-node-${id}`}
      data-node-kind={data.kind}
      data-status={content.status?.state}
      data-card-tone={content.tone}
      data-animated={motion ? 'true' : undefined}
      onContextMenu={event => {
        if (!active || !onContextMenu) {
          return
        }
        event.preventDefault()
        event.stopPropagation()
        pointerStart.current = null
        onContextMenu({ x: event.clientX, y: event.clientY })
      }}
    >
      <div
        role="button"
        tabIndex={active ? 0 : -1}
        className="cove-collapsed-card__launch"
        data-cove-part="compact-base"
        data-node-drag-handle={active ? 'true' : undefined}
        data-testid="node-expand"
        aria-disabled={!active || undefined}
        aria-label={label}
        aria-description={content.status?.label}
        title={content.status ? `${content.title}\n${content.status.label}` : content.title}
        aria-expanded="false"
        aria-controls={`cove-node-runtime-${id}`}
        onPointerDown={event => {
          pointerStart.current =
            active && event.button === 0 ? { x: event.clientX, y: event.clientY } : null
        }}
        onClick={event => {
          event.stopPropagation()
          const start = pointerStart.current
          pointerStart.current = null
          if (
            !active ||
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5)
          ) {
            return
          }
          if (event.shiftKey) {
            onToggleSelection?.()
            return
          }
          onExpand()
        }}
        onKeyDown={event => {
          if (
            active &&
            onContextMenu &&
            (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey))
          ) {
            event.preventDefault()
            event.stopPropagation()
            openMenuAt(event.currentTarget)
            return
          }
          if (active && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault()
            event.stopPropagation()
            onExpand()
          }
        }}
      >
        <span
          className="cove-collapsed-card__pile"
          data-cove-part="compact-pixels"
          aria-hidden="true"
        >
          {pile ? (
            <img
              src={pile.url}
              alt=""
              draggable={false}
              decoding="async"
              data-fresh={pile.fresh || undefined}
            />
          ) : null}
          {motion ? (
            <canvas ref={motionCanvas} width={504} height={160} data-card-motion={motion} />
          ) : null}
        </span>
        <span className="cove-collapsed-card__veil" aria-hidden="true" />
        <span
          className="cove-collapsed-card__text"
          data-mono={content.mono || undefined}
          data-tall={content.secondLine ? undefined : 'true'}
        >
          <span
            className="cove-collapsed-card__title"
            data-cove-part="compact-title"
            data-untitled={content.untitled || undefined}
            data-done={content.done || undefined}
          >
            {content.title}
          </span>
          {content.secondLine ? (
            <span className="cove-collapsed-card__second">{content.secondLine}</span>
          ) : null}
          <CardMeta content={content} />
        </span>
        <span
          className="cove-collapsed-card__slot-frame"
          data-slot={content.slot}
          aria-hidden="true"
        />
        <span
          ref={slotRef}
          className="cove-collapsed-card__slot"
          data-slot={content.slot}
          aria-hidden="true"
        >
          <CardGlyph glyph={content.glyph} />
        </span>
        <span className="cove-collapsed-card__hover-action" aria-hidden="true">
          <ToolIcon name="expand" />
        </span>
      </div>
      {active ? (
        <div className="cove-collapsed-card__toolbar" role="toolbar" aria-label={content.title}>
          <IconButton
            size="xs"
            className="cove-collapsed-card__tool nodrag"
            label={t('canvasCollapse.expandWindow')}
            onClick={event => {
              event.stopPropagation()
              onExpand()
            }}
          >
            <ToolIcon name="expand" />
          </IconButton>
          {onContextMenu ? (
            <IconButton
              size="xs"
              className="cove-collapsed-card__tool nodrag"
              label={t('canvasCollapse.card.moreActions')}
              onClick={event => {
                event.stopPropagation()
                openMenuAt(event.currentTarget)
              }}
            >
              <ToolIcon name="more" />
            </IconButton>
          ) : null}
          {onClose ? (
            <IconButton
              size="xs"
              className="cove-collapsed-card__tool nodrag"
              label={t('canvasCollapse.closeWindow')}
              onClick={event => {
                event.stopPropagation()
                onClose()
              }}
            >
              <ToolIcon name="close" />
            </IconButton>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
