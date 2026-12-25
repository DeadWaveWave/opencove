import React from 'react'
import type { MenuItemShortcut } from '@app/renderer/components/ui/Menu'

/** What a canvas tool says on hover: its name, its key, and what else there is to know. */
export function WorkspaceCanvasToolTip({
  name,
  shortcut,
  hint,
}: {
  name: string
  shortcut?: MenuItemShortcut | null
  hint: string
}): React.JSX.Element {
  return (
    <span className="workspace-canvas-tool-tip">
      <span className="workspace-canvas-tool-tip__name">{name}</span>
      {shortcut ? (
        <kbd className="workspace-canvas-tool-tip__shortcut">{shortcut.label}</kbd>
      ) : null}
      <span className="workspace-canvas-tool-tip__hint">{hint}</span>
    </span>
  )
}
