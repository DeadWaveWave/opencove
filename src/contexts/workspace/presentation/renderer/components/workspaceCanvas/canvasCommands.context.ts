import { createContext, useContext } from 'react'
import type { CanvasCommands } from './canvasCommands'

/**
 * The canvas commands of the canvas that provides them (S9 of #647). `WorkspaceCanvasProviders`
 * provides the object `WorkspaceCanvasInner` composed; a leaf of the chrome reads the family it
 * calls. The value keeps its identity until the workspace or its configuration changes, so a leaf
 * renders for its own props and state and not for a command that was made again.
 */
export const CanvasCommandsContext = createContext<CanvasCommands | null>(null)

export function useCanvasCommands(): CanvasCommands {
  const commands = useContext(CanvasCommandsContext)
  if (!commands) {
    throw new Error('Canvas commands are missing.')
  }
  return commands
}
