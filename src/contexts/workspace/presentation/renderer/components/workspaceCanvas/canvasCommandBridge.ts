/** What the shell can ask the shown canvas to do, from the command center. */
export interface CanvasShellCommands {
  zoomToFit(): void
  zoomToSelection(): void
  cameraBack(): void
  cameraForward(): void
  tidyUp(): void
}

let shown: { workspaceId: string; commands: CanvasShellCommands } | null = null

/** The mounted canvas answers for its project until it is released. */
export function publishCanvasCommands(
  workspaceId: string,
  commands: CanvasShellCommands,
): () => void {
  const entry = { workspaceId, commands }
  shown = entry
  return () => {
    if (shown === entry) {
      shown = null
    }
  }
}

/** Does nothing while the canvas of that project is not shown. */
export function runCanvasCommand(workspaceId: string, command: keyof CanvasShellCommands): void {
  if (shown?.workspaceId === workspaceId) {
    shown.commands[command]()
  }
}
