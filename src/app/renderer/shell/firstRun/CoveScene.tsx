import React, { useEffect, useRef } from 'react'
import { useWindowFocused } from '../hooks/useWindowFocused'
import { createCoveScenePlayer, type CoveScenePlayer } from './createCoveScenePlayer'

/** The sea cave behind the first-run screen; decoration only. */
export function CoveScene({ isCovered }: { isCovered: boolean }): React.JSX.Element {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const playerRef = useRef<CoveScenePlayer | null>(null)
  const isFocused = useWindowFocused()

  useEffect(() => {
    if (!hostRef.current) {
      return undefined
    }
    const player = createCoveScenePlayer(hostRef.current)
    playerRef.current = player
    return () => {
      playerRef.current = null
      player.dispose()
    }
  }, [])

  useEffect(() => playerRef.current?.setFocused(isFocused), [isFocused])
  useEffect(() => playerRef.current?.setCovered(isCovered), [isCovered])

  return <div ref={hostRef} className="cove-scene" aria-hidden="true" />
}
