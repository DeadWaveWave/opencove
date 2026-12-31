import type { WorkspaceNodeKind } from '../../types'

const SHORTCUT_TARGETS = [
  '.terminal-node__terminal .xterm-helper-textarea',
  '[data-testid="task-node-inline-requirement-input"]',
  '[data-testid="note-node-textarea"]',
  '[data-testid="document-node-editor-input"]',
  // Monaco's hidden helper textarea takes focus, but its text never reaches the document.
  'textarea:not([aria-hidden="true"]), input, [contenteditable="true"]',
] as const

const CREATION_TARGETS: Partial<Record<WorkspaceNodeKind, string>> = {
  note: '[data-testid="note-node-textarea"]',
  task: '[data-testid="task-node-inline-requirement-input"]',
  document: '[data-testid="document-node-editor-input"]',
  role: '[data-testid="role-node-input"]',
  website: '.website-node__address-input',
}

/** Focus the real content target. The caller owns intent; this never clicks, selects, or pans. */
export function focusPrimaryNodeContent(
  node: HTMLElement,
  creationKind?: WorkspaceNodeKind,
): boolean {
  if (!node.isConnected || node.closest('[inert]')) {
    return false
  }
  const frameKind = creationKind === 'task' || creationKind === 'image' ? creationKind : null
  const selector = creationKind ? CREATION_TARGETS[creationKind] : null
  const selectors = frameKind
    ? [
        // A local creation activates an empty editor; a filled task keeps frame focus.
        // Hydration and ordinary requirement edits never request creation activation.
        ...(selector && node.querySelector<HTMLTextAreaElement>(selector)?.value.trim() === ''
          ? [selector]
          : []),
        `.${frameKind}-node`,
      ]
    : creationKind
      ? selector
        ? [selector]
        : []
      : SHORTCUT_TARGETS
  for (const targetSelector of selectors) {
    const target = node.querySelector(targetSelector)
    if (!(target instanceof HTMLElement) || target.matches(':disabled')) {
      continue
    }
    const style = getComputedStyle(target)
    if (style.display === 'none' || style.visibility === 'hidden') {
      continue
    }
    if (frameKind && target.matches(`.${frameKind}-node`) && !target.hasAttribute('tabindex')) {
      target.tabIndex = -1
    }
    target.focus({ preventScroll: true })
    if (
      node.ownerDocument.activeElement === target ||
      target.contains(node.ownerDocument.activeElement)
    ) {
      return true
    }
  }
  return false
}
