import { useCallback, useEffect, useState } from 'react'
import type { WorkspaceCanvasMessageTone } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/types'

export type FloatingMessageState = {
  id: number
  text: string
  tone: WorkspaceCanvasMessageTone
} | null

const SHORTEST_MS = 3_200
const LONGEST_MS = 12_000

/** As long as it takes to notice and read; a wide character says about as much as three others. */
function readingTimeMs(text: string): number {
  const wide = text.match(/[\u2e80-\uffef]/gu)?.length ?? 0
  const reading = 1_200 + wide * 160 + (text.length - wide) * 55
  return Math.min(LONGEST_MS, Math.max(SHORTEST_MS, reading))
}

export function useFloatingMessage(): {
  floatingMessage: FloatingMessageState
  showMessage: (message: string, tone?: WorkspaceCanvasMessageTone) => void
} {
  const [floatingMessage, setFloatingMessage] = useState<FloatingMessageState>(null)

  useEffect(() => {
    if (!floatingMessage) {
      return
    }

    const timeoutId = window.setTimeout(() => {
      setFloatingMessage(current => (current?.id === floatingMessage.id ? null : current))
    }, readingTimeMs(floatingMessage.text))

    return () => {
      window.clearTimeout(timeoutId)
    }
  }, [floatingMessage])

  const showMessage = useCallback(
    (message: string, tone: WorkspaceCanvasMessageTone = 'info'): void => {
      setFloatingMessage({ id: Date.now(), text: message, tone })
    },
    [],
  )

  return { floatingMessage, showMessage }
}
