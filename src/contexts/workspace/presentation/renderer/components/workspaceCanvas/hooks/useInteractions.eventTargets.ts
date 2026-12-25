export function shouldFocusNodeFromClickTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return true
  }

  // The box around a window shows only at the corners its shape leaves out: that is beside it, and
  // where a text selection dragged out of a terminal can end.
  if (target.matches('.cove-node-presentation__runtime')) {
    return false
  }

  if (target.closest('[data-node-drag-handle=true]')) {
    return false
  }

  if (target.closest('.nodrag')) {
    return false
  }

  if (target.closest('.terminal-node__terminal')) {
    return false
  }

  if (target.closest('button')) {
    return false
  }

  return true
}

/**
 * The window whose header was double-clicked, or null. The title is left out, because a click on it
 * renames, and so is every control in the header.
 */
export function resolveHeaderDoubleClickNodeId(target: EventTarget | null): string | null {
  if (
    !(target instanceof Element) ||
    !target.closest('[data-node-drag-handle=true]') ||
    target.closest('[data-cove-title-gesture], .nodrag, button, a, input, textarea, [role=button]')
  ) {
    return null
  }
  return target.closest('.react-flow__node')?.getAttribute('data-id') ?? null
}

export function isPanePointerDragStartTarget(target: EventTarget | null): target is Element {
  return Boolean(
    target instanceof Element &&
    !target.closest('.react-flow__node') &&
    (target.closest('.react-flow__pane') ||
      target.closest('.react-flow__renderer') ||
      target.closest('.react-flow__background')),
  )
}

export function isCanvasDoubleClickCreateTarget(target: EventTarget | null): target is Element {
  if (!(target instanceof Element)) {
    return false
  }

  const isFlowClickTarget =
    target.closest('.react-flow__pane') ||
    target.closest('.react-flow__renderer') ||
    target.closest('.react-flow__background')
  if (!isFlowClickTarget) {
    return false
  }

  if (
    target.closest('.react-flow__node') ||
    target.closest('.react-flow__panel') ||
    target.closest('.react-flow__minimap') ||
    target.closest('.react-flow__controls') ||
    target.closest('.workspace-space-caption__row, .canvas-space-card') ||
    target.closest('.workspace-space-region__drag-handle') ||
    target.closest('button, input, textarea, select, a')
  ) {
    return false
  }

  return true
}
