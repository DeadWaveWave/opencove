import { useEffect, type RefObject } from 'react'
import type { CardMotion, CardTone } from './cardContent'
import type { ImageColorGrid } from './cardImageColors'
import {
  buildCardPile,
  motionFrame,
  motionPhaseOfStep,
  motionStepAt,
  type PileMood,
} from './cardMosaic'
import type { CardPalette } from './cardPalette'
import { grainFill, paintGrains } from './cardPileImage'

/**
 * One clock for every moving card: a single animation frame loop that wakes each card only when
 * its loop's step changes (15 times a second at the default 2.4 s), so cards stay in step and idle
 * frames cost nothing. The loop stops when no card is moving; the browser pauses it in a hidden
 * window.
 */
type Tick = (step: number) => void
const ticks = new Map<Tick, { loopMs: number; step: number }>()
let frame = 0

function loop(now: number): void {
  for (const [tick, clock] of ticks) {
    const step = motionStepAt(now, clock.loopMs)
    if (step !== clock.step) {
      clock.step = step
      tick(step)
    }
  }
  frame = requestAnimationFrame(loop)
}

function joinClock(tick: Tick, loopMs: number): () => void {
  const step = motionStepAt(performance.now(), loopMs)
  ticks.set(tick, { loopMs, step })
  if (ticks.size === 1) {
    frame = requestAnimationFrame(loop)
  }
  tick(step)
  return () => {
    ticks.delete(tick)
    if (ticks.size === 0) {
      cancelAnimationFrame(frame)
    }
  }
}

/**
 * Draws a running card's motion on its own small canvas, over the still pile, only while the card
 * is on screen. A terminal's `stream` draws only while it prints: the output activity owner marks
 * the gate element with `data-output-active` (a loading page streams without a gate).
 */
export function useCardMotion({
  canvas,
  gate,
  seed,
  mood,
  motion,
  tone,
  palette,
  image,
  loopMs,
}: {
  canvas: RefObject<HTMLCanvasElement | null>
  /** Set for a terminal: draw only while this element carries `data-output-active`. */
  gate: RefObject<HTMLElement | null> | null
  seed: string
  mood: PileMood
  /** Null when the card does not move (or motion is off). */
  motion: CardMotion | null
  tone: CardTone
  palette: CardPalette
  image: ImageColorGrid | null
  /** The theme's working duration; one loop of the motion. */
  loopMs: number
}): void {
  const { density, top, quiet, broken } = mood
  useEffect(() => {
    const element = canvas.current
    const context = element?.getContext('2d')
    if (!element || !context || !motion) {
      return
    }
    const cells = buildCardPile(seed, { density, top, quiet, broken })
    const fill = grainFill(palette, tone, image)
    const draw: Tick = step => {
      context.clearRect(0, 0, element.width, element.height)
      if (gate && !gate.current?.hasAttribute('data-output-active')) {
        return
      }
      paintGrains(context, motionFrame(cells, motion, motionPhaseOfStep(step)), fill)
    }
    let leave: (() => void) | null = null
    const show = (visible: boolean) => {
      if (visible && !leave) {
        leave = joinClock(draw, loopMs)
      } else if (!visible && leave) {
        leave()
        leave = null
        context.clearRect(0, 0, element.width, element.height)
      }
    }
    const observer =
      typeof IntersectionObserver === 'function'
        ? new IntersectionObserver(entries => show(entries.some(entry => entry.isIntersecting)))
        : null
    if (observer) {
      observer.observe(element)
    } else {
      show(true)
    }
    return () => {
      observer?.disconnect()
      show(false)
    }
  }, [broken, canvas, density, gate, image, loopMs, motion, palette, quiet, seed, tone, top])
}
