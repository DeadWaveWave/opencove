import React, { useMemo, useState } from 'react'
import { ShellSlotsContext, useShellSlotsState } from '../shellSlots'
import { ShellWallCoverContext, ShellWallLayerContext } from '../shellWallLayer'
import { ShowcaseHint } from '../showcase/ShowcaseHint'

/**
 * The app shell's root. Its first child is the wall layer the canvas paints its pixel wall
 * into, so the wall fills the window and the top bar and sidebar float on it (Tide). It also
 * holds whether a sheet covers the canvas, which the settings page sets while it is open, and
 * the slots the canvas puts its tools and navigator into.
 */
export function AppShellFrame({
  isFirstRun,
  isSidebarCollapsed,
  sidebar,
  children,
}: {
  /** Without a project there is only the first-run screen: no sidebar, a bare top bar. */
  isFirstRun: boolean
  isSidebarCollapsed: boolean
  sidebar: { isMobile: boolean }
  children: React.ReactNode
}): React.JSX.Element {
  const [wallLayer, setWallLayer] = useState<HTMLDivElement | null>(null)
  const [covered, setCovered] = useState(false)
  const cover = useMemo(() => ({ covered, setCovered }), [covered])
  const slots = useShellSlotsState()
  return (
    <div
      className={`app-shell ${isSidebarCollapsed ? 'app-shell--sidebar-collapsed' : ''}${sidebar.isMobile ? ' app-shell--mobile-navigation' : ''}${isFirstRun ? ' app-shell--first-run' : ''}`}
    >
      <div ref={setWallLayer} className="app-shell__wall" aria-hidden="true" />
      <ShellWallLayerContext.Provider value={wallLayer}>
        <ShellWallCoverContext.Provider value={cover}>
          <ShellSlotsContext.Provider value={slots}>{children}</ShellSlotsContext.Provider>
        </ShellWallCoverContext.Provider>
      </ShellWallLayerContext.Provider>
      <ShowcaseHint />
    </div>
  )
}
