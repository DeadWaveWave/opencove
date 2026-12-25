import React, { useLayoutEffect, useRef, type JSX } from 'react'
import type { SessionGlance } from '../glance/agentGlance'
import { forgetPicture, paintPicture } from './picturePainter'

/**
 * The small landscape an agent keeps for life. Its shape says which agent this is, its light what
 * state the agent is in; both also stand on the card in words.
 */
export const AgentPicture = React.memo(function AgentPicture({
  agentId,
  state,
  underChip = false,
  className,
}: {
  agentId: string
  state: SessionGlance['state']
  /** The state stands over its top right corner. */
  underChip?: boolean
  className?: string
}): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    if (canvasRef.current) {
      paintPicture(canvasRef.current, { seed: agentId, state, underChip })
    }
  }, [agentId, state, underChip])
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    return () => {
      if (canvas) {
        forgetPicture(canvas)
      }
    }
  }, [])
  return (
    <canvas
      ref={canvasRef}
      className={className ? `agent-picture ${className}` : 'agent-picture'}
      aria-hidden="true"
    />
  )
})
