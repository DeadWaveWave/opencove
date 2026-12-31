/**
 * The window a close request means. Main names it, because only main knows which contents had the
 * keyboard: a website page is a native view, so the canvas DOM cannot see that it took the focus.
 * `canvas-focus` is the canvas's own choice: its focused window, or else its only selected one.
 */
export type CloseNodeTarget = { kind: 'canvas-focus' } | { kind: 'node'; nodeId: string }

export type ApplicationShortcutEvent =
  | { type: 'close-node'; target: CloseNodeTarget }
  | { type: 'quit-armed' }
  | { type: 'quit-cancelled' }

function isCloseNodeTarget(value: unknown): value is CloseNodeTarget {
  if (typeof value !== 'object' || value === null || !('kind' in value)) {
    return false
  }
  return (
    value.kind === 'canvas-focus' ||
    (value.kind === 'node' &&
      'nodeId' in value &&
      typeof value.nodeId === 'string' &&
      value.nodeId.trim().length > 0)
  )
}

export function isApplicationShortcutEvent(value: unknown): value is ApplicationShortcutEvent {
  if (typeof value !== 'object' || value === null || !('type' in value)) {
    return false
  }
  return value.type === 'close-node'
    ? 'target' in value && isCloseNodeTarget(value.target)
    : value.type === 'quit-armed' || value.type === 'quit-cancelled'
}
