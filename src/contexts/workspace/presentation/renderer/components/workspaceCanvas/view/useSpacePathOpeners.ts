import { useEffect, useState } from 'react'
import type { WorkspacePathOpener } from '@shared/contracts/dto'
import type { SpaceActionMenuState } from '../types'

export interface SpacePathOpenerScope {
  /** The folder of the Space; custom Open in targets are offered for it. */
  path: string
  projectRoot: string
  /** The Space's `targetMountId`; Main decides whether that mount is on this computer. */
  mountId: string | null
}

/**
 * Loads the path openers each time the Space action menu opens; only that menu shows them.
 * Without a scope only the detected apps come back.
 */
export function useSpacePathOpeners(
  menu: SpaceActionMenuState | null,
  scope: SpacePathOpenerScope | null = null,
): WorkspacePathOpener[] {
  const [openers, setOpeners] = useState<WorkspacePathOpener[]>([])
  const path = scope?.path ?? null
  const projectRoot = scope?.projectRoot ?? null
  const mountId = scope?.mountId ?? null

  useEffect(() => {
    if (menu === null) {
      return
    }

    let active = true
    setOpeners(previous => (previous.length === 0 ? previous : []))
    const listPathOpeners = window.opencoveApi?.workspace?.listPathOpeners
    if (typeof listPathOpeners === 'function') {
      const request =
        path !== null && projectRoot !== null
          ? listPathOpeners({ path, projectRoot, mountId })
          : listPathOpeners()
      void request
        .then(result => {
          if (active) {
            setOpeners(result.openers)
          }
        })
        .catch(() => {
          if (active) {
            setOpeners(previous => (previous.length === 0 ? previous : []))
          }
        })
    }

    return () => {
      active = false
    }
  }, [menu, path, projectRoot, mountId])

  return openers
}
