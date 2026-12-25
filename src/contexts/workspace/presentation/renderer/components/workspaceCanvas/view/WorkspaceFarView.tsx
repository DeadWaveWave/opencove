import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useReactFlow, ViewportPortal, type Node } from '@xyflow/react'
import type { TerminalNodeData } from '../../../types'
import { GlanceCard } from '../glance/GlanceCard'
import type { WindowLod } from './canvasLod'
import { useAgentNameWords } from '../../../utils/useAgentNameWords'
import { buildFarTiles, type FarTile } from './farTiles'
import { useWindowLod } from './useCanvasLod'

/** One card cross-fades with its window over this long; reduced motion switches at once. */
const FADE_MS = 160
/** Cards further from the middle of the view follow by up to this much, so the change runs outwards. */
const WAVE_MS = 90

/** Keeps the cards for one fade after windows are live again, so they fade out. */
function useFarViewExit(lod: WindowLod): boolean {
  const [leaving, setLeaving] = useState(false)
  const [previous, setPrevious] = useState(lod)
  if (previous !== lod) {
    setPrevious(lod)
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    setLeaving(lod === 'live' && !reducedMotion)
  }
  useEffect(() => {
    if (!leaving) {
      return undefined
    }
    const timer = window.setTimeout(() => setLeaving(false), FADE_MS + WAVE_MS)
    return () => window.clearTimeout(timer)
  }, [leaving])
  return leaving
}

/** Gives each card its place in the wave, once per crossing, before it is painted. */
function useWave(
  layerRef: React.RefObject<HTMLDivElement | null>,
  canvasRef: React.RefObject<HTMLDivElement | null>,
  live: boolean,
  tiles: readonly FarTile[],
): void {
  const reactFlow = useReactFlow()
  const tilesRef = useRef(tiles)
  tilesRef.current = tiles
  useLayoutEffect(() => {
    const layer = layerRef.current
    const canvas = canvasRef.current
    if (!layer || !canvas) {
      return
    }
    const { x, y, zoom } = reactFlow.getViewport()
    const middle = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 }
    const reach = Math.hypot(middle.x, middle.y) || 1
    tilesRef.current.forEach((tile, index) => {
      const distance = Math.hypot(
        (tile.x + tile.width / 2) * zoom + x - middle.x,
        (tile.y + tile.height / 2) * zoom + y - middle.y,
      )
      const card = layer.children[index] as HTMLElement | undefined
      card?.style.setProperty(
        '--workspace-far-tile-delay',
        `${Math.round(Math.min(1, distance / reach) * WAVE_MS)}ms`,
      )
    })
  }, [canvasRef, layerRef, live, reactFlow])
}

/** The window under the pointer, or under its card where the card takes the pointer itself. */
function useHoveredWindow(
  canvasRef: React.RefObject<HTMLDivElement | null>,
  enabled: boolean,
): string | null {
  const [hovered, setHovered] = useState<string | null>(null)
  useEffect(() => {
    const canvas = canvasRef.current
    if (!enabled || !canvas) {
      return undefined
    }
    const follow = (event: PointerEvent) => {
      if (event.buttons === 0 && event.target instanceof Element) {
        const window = event.target.closest<HTMLElement>('.react-flow__node, .workspace-far-tile')
        setHovered(window?.dataset.id ?? window?.dataset.nodeId ?? null)
      }
    }
    const leave = () => setHovered(null)
    canvas.addEventListener('pointerover', follow)
    canvas.addEventListener('pointerleave', leave)
    return () => {
      canvas.removeEventListener('pointerover', follow)
      canvas.removeEventListener('pointerleave', leave)
      setHovered(null)
    }
  }, [canvasRef, enabled])
  return hovered
}

/**
 * Below about 55% zoom a window is too small to read, so it is drawn as a card in its place, in a
 * single layer above the windows. The card is the window's box at canvas scale; its face is laid
 * out at screen scale, so text keeps one size and a smaller card simply holds less. Windows stay
 * mounted at their size with their content skipped by CSS, so terminals, editors and pages keep
 * running and keep every pointer interaction; of a card, only its answer field takes the pointer.
 */
export const WorkspaceFarView = React.memo(function WorkspaceFarView({
  canvasRef,
  nodes,
}: {
  canvasRef: React.RefObject<HTMLDivElement | null>
  nodes: Node<TerminalNodeData>[]
}): React.JSX.Element | null {
  const layerRef = useRef<HTMLDivElement>(null)
  const lod = useWindowLod(canvasRef)
  const leaving = useFarViewExit(lod)
  const shown = lod !== 'live' || leaving
  const words = useAgentNameWords()
  const tiles = useMemo(() => (shown ? buildFarTiles(nodes, words) : []), [shown, nodes, words])
  const hovered = useHoveredWindow(canvasRef, lod === 'glance')
  const selected = tiles.filter(tile => tile.selected)
  const reached = hovered ?? (selected.length === 1 ? selected[0]?.id : null)
  useWave(layerRef, canvasRef, lod === 'live', tiles)
  if (!shown) {
    return null
  }
  return (
    <ViewportPortal>
      <div
        ref={layerRef}
        className="workspace-far-view"
        data-testid="workspace-far-view"
        data-leaving={leaving || undefined}
      >
        {tiles.map(tile => (
          <GlanceCard
            key={tile.id}
            {...tile}
            detailed={lod === 'glance' || leaving}
            reached={tile.id === reached}
          />
        ))}
      </div>
    </ViewportPortal>
  )
})
