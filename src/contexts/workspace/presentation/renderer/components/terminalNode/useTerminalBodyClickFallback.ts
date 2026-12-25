import { useCallback, useRef } from 'react'
import type { TerminalNodeInteractionOptions } from '../TerminalNode.types'
import { resolveTerminalNodeInteraction } from './interaction'

const TERMINAL_BODY_CLICK_DISTANCE_THRESHOLD_PX = 6

type TerminalBodyPointerDraft = {
  pointerId: number
  startX: number
  startY: number
  didDrag: boolean
}

export function useTerminalBodyClickFallback(
  onInteractionStart?: (options?: TerminalNodeInteractionOptions) => void,
) {
  const terminalBodyPointerDownRef = useRef<TerminalBodyPointerDraft | null>(null)
  /**
   * The click that follows a press on the terminal: a plain press has acted already when its click
   * reaches the terminal, and one that ends a text selection never acts, wherever it lands.
   */
  const ignoredClickRef = useRef<'press' | 'selection' | null>(null)

  const handlePointerDownCapture = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return
    }

    const interaction = resolveTerminalNodeInteraction(event.target)
    if (
      !interaction ||
      interaction.normalizeViewport !== true ||
      interaction.selectNode !== false
    ) {
      return
    }

    terminalBodyPointerDownRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      didDrag: false,
    }
  }, [])

  const handlePointerMoveCapture = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const draft = terminalBodyPointerDownRef.current
    if (!draft || draft.pointerId !== event.pointerId || draft.didDrag) {
      return
    }

    const dx = event.clientX - draft.startX
    const dy = event.clientY - draft.startY
    if (Math.hypot(dx, dy) > TERMINAL_BODY_CLICK_DISTANCE_THRESHOLD_PX) {
      terminalBodyPointerDownRef.current = {
        ...draft,
        didDrag: true,
      }
    }
  }, [])

  const handlePointerUp = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const draft = terminalBodyPointerDownRef.current
      terminalBodyPointerDownRef.current = null

      if (!draft || draft.pointerId !== event.pointerId) {
        return
      }

      if (draft.didDrag) {
        ignoredClickRef.current = 'selection'
        window.setTimeout(() => {
          ignoredClickRef.current = null
        }, 0)
        return
      }

      const isLinkGesture =
        event.target instanceof Element && event.target.closest('[data-cove-link-gesture="true"]')
      const shiftKey = event.shiftKey

      // Links own navigation, but their click must still stay out of ReactFlow's
      // selection handler, whose selection rectangle takes focus from xterm.
      ignoredClickRef.current = 'press'
      window.setTimeout(() => {
        ignoredClickRef.current = null
        if (isLinkGesture) {
          return
        }
        onInteractionStart?.({
          normalizeViewport: true,
          selectNode: shiftKey,
          shiftKey,
        })
      }, 0)
    },
    [onInteractionStart],
  )

  const consumeIgnoredClick = useCallback((target: EventTarget | null) => {
    if (ignoredClickRef.current === null) {
      return false
    }

    if (ignoredClickRef.current === 'press') {
      const interaction = resolveTerminalNodeInteraction(target)
      if (
        !interaction ||
        interaction.normalizeViewport !== true ||
        interaction.selectNode !== false
      ) {
        return false
      }
    }

    ignoredClickRef.current = null
    return true
  }, [])

  return {
    consumeIgnoredClick,
    handlePointerDownCapture,
    handlePointerMoveCapture,
    handlePointerUp,
  }
}
