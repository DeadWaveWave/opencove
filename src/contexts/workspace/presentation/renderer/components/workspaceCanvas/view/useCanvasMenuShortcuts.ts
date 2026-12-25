import { useMemo } from 'react'
import {
  describeKeyChord,
  resolveCommandKeybinding,
  type KeybindingOverrides,
  type KeyChordDescription,
  type WorkspaceCanvasCommandId,
} from '@contexts/settings/domain/keybindings'

export type CanvasMenuShortcuts = {
  createTerminal: KeyChordDescription | null
  createNote: KeyChordDescription | null
  createAgent: KeyChordDescription | null
  createSpace: KeyChordDescription | null
  zoomToFit: KeyChordDescription | null
}

/**
 * The chords the canvas shortcut handler runs for the commands that menus and tools also offer,
 * resolved through the same overrides so none of them shows a stale or unassigned shortcut.
 */
export function useCanvasMenuShortcuts(keybindings: KeybindingOverrides): CanvasMenuShortcuts {
  const platform =
    typeof window !== 'undefined' && window.opencoveApi?.meta?.platform
      ? window.opencoveApi.meta.platform
      : undefined

  return useMemo(() => {
    const describe = (commandId: WorkspaceCanvasCommandId): KeyChordDescription | null =>
      describeKeyChord(
        platform,
        resolveCommandKeybinding({ commandId, overrides: keybindings, platform }),
      )

    return {
      createTerminal: describe('workspaceCanvas.createTerminal'),
      createNote: describe('workspaceCanvas.createNote'),
      createAgent: describe('workspaceCanvas.createAgent'),
      createSpace: describe('workspaceCanvas.createSpace'),
      zoomToFit: describe('workspaceCanvas.zoomToFit'),
    }
  }, [keybindings, platform])
}
