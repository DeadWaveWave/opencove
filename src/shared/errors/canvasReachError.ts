/** The refusal a delegated session gets for any canvas operation (D7, #785). */
export function canvasUnreachableDetails(operationId: string) {
  return {
    reason: 'canvas_unreachable' as const,
    operationId,
    message: `${operationId} is not available in this terminal: it runs on another Worker, and the canvas lives on your Home Worker, which this Worker cannot reach. Canvas and agent collaboration commands are available only to terminals and agents that run on Home.`,
    hint: 'Check canvasReachable with "opencove whoami" before using canvas commands. Files and Git on this machine remain available; run "opencove api ops" to see what this terminal can use.',
  }
}

export function isCanvasUnreachable(details: unknown): boolean {
  return (
    typeof details === 'object' &&
    details !== null &&
    (details as { reason?: unknown }).reason === 'canvas_unreachable'
  )
}
