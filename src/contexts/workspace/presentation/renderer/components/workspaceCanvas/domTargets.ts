const TERMINAL_FOCUS_SCOPE_SELECTOR = '[data-cove-focus-scope="terminal"]'

/** Whether a key pressed on `target` belongs to a terminal: its program, or its find bar. */
export function isTerminalDomTarget(target: EventTarget | null): boolean {
  const element = target instanceof Element ? target : document.activeElement
  return Boolean(element?.closest(TERMINAL_FOCUS_SCOPE_SELECTOR))
}

export function isEditableDomTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false
  }

  if (target.closest(TERMINAL_FOCUS_SCOPE_SELECTOR)) {
    return true
  }

  if (target.isContentEditable || target.closest('[contenteditable="true"]')) {
    return true
  }

  const { tagName } = target
  return tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT'
}

export function shouldFocusCanvasForPointerTarget(target: EventTarget | null): boolean {
  if (target instanceof Element && target.closest('[data-cove-focus-scope="file-browser"]')) {
    return false
  }
  return !isEditableDomTarget(target)
}

/** How long a window may take to show its input. A busy machine needs seconds for a project. */
export const INPUT_FOCUS_WAIT_MS = 5000

/**
 * Whether a key press says that the user has moved on from a window whose input is still coming.
 * A held shortcut has not, and neither has text typed ahead: nothing else takes it.
 */
export function leavesPendingInputFocus(event: KeyboardEvent): boolean {
  if (event.repeat) {
    return false
  }
  const isText = event.key?.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey
  return !isText || isEditableDomTarget(document.activeElement)
}
