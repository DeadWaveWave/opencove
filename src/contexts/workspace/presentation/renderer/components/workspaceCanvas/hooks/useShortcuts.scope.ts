import { isEditableDomTarget } from '../domTargets'

const OWNED_INPUT_SELECTOR = [
  '[contenteditable]:not([contenteditable="false"])',
  '[data-cove-focus-scope="document-editor"]',
  '[data-cove-focus-scope="file-browser"]',
  '.monaco-editor',
  '.cm-editor',
  '.workspace-space-explorer',
  '.workspace-space-quick-preview',
  '.workspace-context-menu',
  '[role="tree"]',
  '[role="menu"]',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[inert]',
].join(', ')

/** Whether a dialog is open in front of the canvas. */
export function isCanvasBlocked(canvas: HTMLElement): boolean {
  return Boolean(
    canvas.closest('[inert], [aria-hidden="true"]') ||
    document.querySelector('[aria-modal="true"]:not([hidden]):not([aria-hidden="true"])'),
  )
}

function ownsItsInput(element: Element | null): boolean {
  return isEditableDomTarget(element) || Boolean(element?.closest(OWNED_INPUT_SELECTOR))
}

/** Whether the canvas can have the keyboard without taking it from a field, dialog or menu. */
export function isCanvasFocusFree(canvas: HTMLElement): boolean {
  const active = document.activeElement
  // A surface that is leaving is inert, and the browser takes the focus off it a moment later.
  return !isCanvasBlocked(canvas) && (!ownsItsInput(active) || Boolean(active?.closest('[inert]')))
}

/** Canvas pointer-down already focuses its root. Never infer ownership from a
 * selected node: its selection can outlive focus moving to another surface. */
export function ownsCanvasAgentShortcut(canvas: HTMLElement | null, event: KeyboardEvent): boolean {
  if (!canvas || isCanvasBlocked(canvas)) {
    return false
  }
  const active = document.activeElement
  const target = event.target instanceof Element ? event.target : null
  if (!active || !canvas.contains(active)) {
    return false
  }
  // Some native keyboard dispatches target body even though canvas owns focus.
  if (target && target !== document.body && !canvas.contains(target)) {
    return false
  }
  return !ownsItsInput(active) && !ownsItsInput(target)
}
