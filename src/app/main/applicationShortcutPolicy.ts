export const QUIT_CONFIRMATION_INTERVAL_MS = 1_500

interface ShortcutInput {
  type: string
  key: string
  meta: boolean
  control: boolean
  alt: boolean
  shift: boolean
  isAutoRepeat: boolean
}

export type ShortcutAction = 'close-selected-node' | 'quit-armed' | 'quit'

export function createApplicationShortcutPolicy(platform: string, now = () => performance.now()) {
  let armedAt: number | null = null
  let quitting = false

  const isMac = platform === 'darwin'

  const reset = (): void => {
    armedAt = null
  }

  /**
   * Ctrl+W deletes a word in a terminal, and only the page knows whether one has the focus, so
   * there the key is the page's. Ctrl+Shift+W means nothing to a terminal and closes from anywhere.
   */
  const closesNode = (key: string, shift: boolean, inPage: boolean): boolean =>
    key === 'w' && (isMac ? !shift : shift || !inPage)

  return {
    reset,
    hasPendingQuit: (): boolean => armedAt !== null,
    /** `inPage` is false for a key pressed in a native website view, which has a page of its own. */
    handle(
      input: ShortcutInput,
      { inPage }: { inPage: boolean },
    ): {
      consumed: boolean
      action?: ShortcutAction
      cancelled?: boolean
    } {
      const key = input.key.toLowerCase()
      const modifier = isMac ? input.meta && !input.control : input.control && !input.meta
      const chord = modifier && !input.alt
      if (
        chord &&
        (closesNode(key, input.shift, inPage) || (key === 'q' && isMac && !input.shift))
      ) {
        if (input.type !== 'keyDown' || input.isAutoRepeat || quitting) {
          return { consumed: true }
        }
        if (key === 'w') {
          const cancelled = armedAt !== null
          reset()
          return {
            consumed: true,
            action: 'close-selected-node',
            ...(cancelled ? { cancelled: true } : {}),
          }
        }
        const timestamp = now()
        if (armedAt !== null && timestamp - armedAt < QUIT_CONFIRMATION_INTERVAL_MS) {
          quitting = true
          reset()
          return { consumed: true, action: 'quit' }
        }
        armedAt = timestamp
        return { consumed: true, action: 'quit-armed' }
      }
      if (input.type === 'keyDown' && !['meta', 'control'].includes(key)) {
        const cancelled = armedAt !== null
        reset()
        return { consumed: false, ...(cancelled ? { cancelled: true } : {}) }
      }
      return { consumed: false }
    },
  }
}
