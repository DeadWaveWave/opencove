import type { TerminalClipboardSnapshot } from '@shared/contracts/dto'
import {
  formatTerminalPaste,
  isLinuxTerminalPasteShortcut,
  isMacTerminalPasteShortcut,
  isWindowsTerminalPasteShortcut,
  readTextFromClipboard,
} from './inputBridge'
import type { TerminalInputOrder } from './terminalInputOrder'

export function resolveTerminalImagePasteSequence(
  provider: string | null,
  platform: string,
): string {
  // Pi changed its Windows default to Alt+V; Kimi still binds Ctrl+V.
  return platform === 'win32' && (provider === 'pi' || provider === 'claude-code')
    ? '\u001bv'
    : '\u0016'
}

export function createTerminalClipboardHandler(options: {
  provider: string | null
  getProvider?: () => string | null
  platform: string
  readClipboard?: () => Promise<TerminalClipboardSnapshot>
  write: (data: string) => void
  isBracketedPasteMode: () => boolean
  isDisposed: () => boolean
  inputOrder: Pick<TerminalInputOrder, 'push' | 'reserve'>
}): (event: KeyboardEvent) => boolean {
  // The web client says `browser` for a platform it has no name for (ChromeOS, Android). The key
  // handler behind this one then asks the navigator and would paste without a place in the order.
  const platformInfo =
    options.platform === 'browser'
      ? navigator
      : { platform: options.platform === 'darwin' ? 'MacIntel' : options.platform }
  const readClipboard =
    options.readClipboard ??
    (async () => {
      const clipboard = window.opencoveApi?.clipboard
      return typeof clipboard?.readTerminalPaste === 'function'
        ? await clipboard.readTerminalPaste()
        : { text: await readTextFromClipboard(), hasImage: false }
    })

  return event => {
    if (event.type !== 'keydown') {
      return false
    }
    const provider = options.getProvider ? options.getProvider() : options.provider
    const isNativeAlias =
      options.platform === 'win32' &&
      provider !== null &&
      ['pi', 'kimi', 'codex', 'claude-code'].includes(provider) &&
      event.key.toLowerCase() === 'v' &&
      event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey
    if (
      !isNativeAlias &&
      !isWindowsTerminalPasteShortcut(event, platformInfo) &&
      !isMacTerminalPasteShortcut(event, platformInfo) &&
      !isLinuxTerminalPasteShortcut(event, platformInfo)
    ) {
      return false
    }

    event.preventDefault()
    event.stopPropagation()
    if (isNativeAlias) {
      if (!options.isDisposed()) {
        options.inputOrder.push(() =>
          options.write(resolveTerminalImagePasteSequence(provider, options.platform)),
        )
      }
      return true
    }
    // Start reading at the gesture and keep its place: neither a later paste nor the keys typed
    // meanwhile may reach the PTY first.
    const deliverInPlace = options.inputOrder.reserve()
    void Promise.resolve()
      .then(readClipboard)
      .then(
        clipboard =>
          deliverInPlace(() => {
            if (options.isDisposed()) {
              return
            }
            if (clipboard.hasImage) {
              if (!options.getProvider || options.getProvider() === provider) {
                options.write(resolveTerminalImagePasteSequence(provider, options.platform))
              }
              return
            }
            if (clipboard.text.length > 0) {
              options.write(formatTerminalPaste(clipboard.text, options.isBracketedPasteMode()))
            }
          }),
        () => deliverInPlace(),
      )
    return true
  }
}
