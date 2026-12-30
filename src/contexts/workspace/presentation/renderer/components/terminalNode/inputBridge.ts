type PtyWriteEncoding = 'utf8' | 'binary'

type PtyWritePayload = {
  data: string
  encoding: PtyWriteEncoding
}

type TerminalClipboardController = {
  getSelection: () => string
  hasSelection: () => boolean
}

type PtyWriteQueue = {
  enqueue: (data: string, encoding?: PtyWriteEncoding) => void
  flush: () => void
  whenIdle?: () => Promise<void>
}

type PlatformInfo = {
  platform?: string
  userAgent?: string
}

export function isWindowsPlatform(platformInfo: PlatformInfo | undefined = navigator): boolean {
  if (!platformInfo) {
    return false
  }

  return /win/i.test(platformInfo.platform ?? '') || /windows/i.test(platformInfo.userAgent ?? '')
}

export function isLinuxPlatform(platformInfo: PlatformInfo | undefined = navigator): boolean {
  if (!platformInfo) {
    return false
  }

  return /linux/i.test(platformInfo.platform ?? '') || /linux/i.test(platformInfo.userAgent ?? '')
}

export function isWindowsTerminalCopyShortcut(
  event: Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'key' | 'metaKey' | 'shiftKey'>,
  platformInfo: PlatformInfo | undefined = navigator,
): boolean {
  return (
    isWindowsPlatform(platformInfo) &&
    event.key.toLowerCase() === 'c' &&
    event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey
  )
}

export function isWindowsTerminalPasteShortcut(
  event: Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'key' | 'metaKey' | 'shiftKey'>,
  platformInfo: PlatformInfo | undefined = navigator,
): boolean {
  if (!isWindowsPlatform(platformInfo) || event.metaKey || event.altKey) {
    return false
  }

  if (event.key.toLowerCase() === 'v') {
    return event.ctrlKey && !event.shiftKey
  }

  return event.key === 'Insert' && event.shiftKey && !event.ctrlKey
}

export function isMacPlatform(platformInfo: PlatformInfo | undefined = navigator): boolean {
  if (!platformInfo) {
    return false
  }

  return /mac/i.test(platformInfo.platform ?? '') || /macintosh/i.test(platformInfo.userAgent ?? '')
}

export function isMacTerminalPasteShortcut(
  event: Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'key' | 'metaKey' | 'shiftKey'>,
  platformInfo: PlatformInfo | undefined = navigator,
): boolean {
  if (!isMacPlatform(platformInfo) || event.ctrlKey || event.altKey) {
    return false
  }

  return event.key.toLowerCase() === 'v' && event.metaKey && !event.shiftKey
}

export function isLinuxTerminalCopyShortcut(
  event: Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'key' | 'metaKey' | 'shiftKey'>,
  platformInfo: PlatformInfo | undefined = navigator,
): boolean {
  return (
    isLinuxPlatform(platformInfo) &&
    event.key.toLowerCase() === 'c' &&
    event.ctrlKey &&
    event.shiftKey &&
    !event.metaKey &&
    !event.altKey
  )
}

export function isLinuxTerminalPasteShortcut(
  event: Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'key' | 'metaKey' | 'shiftKey'>,
  platformInfo: PlatformInfo | undefined = navigator,
): boolean {
  return (
    isLinuxPlatform(platformInfo) &&
    event.key.toLowerCase() === 'v' &&
    event.ctrlKey &&
    event.shiftKey &&
    !event.metaKey &&
    !event.altKey
  )
}

type MacKeyboardRemapEvent = Pick<
  KeyboardEvent,
  'altKey' | 'ctrlKey' | 'key' | 'metaKey' | 'shiftKey'
>

export function getMacKeyboardRemap(
  event: MacKeyboardRemapEvent,
  platformInfo: PlatformInfo | undefined = navigator,
): string | null {
  if (!isMacPlatform(platformInfo) || event.ctrlKey) {
    return null
  }

  if (event.metaKey && !event.altKey && !event.shiftKey) {
    if (event.key === 'Backspace') {
      return '\x15'
    }

    if (event.key === 'ArrowLeft') {
      return '\x01'
    }

    if (event.key === 'ArrowRight') {
      return '\x05'
    }
  }

  if (event.altKey && !event.metaKey && !event.shiftKey) {
    if (event.key === 'ArrowLeft') {
      return '\x1bb'
    }

    if (event.key === 'ArrowRight') {
      return '\x1bf'
    }

    if (event.key === 'Backspace') {
      return '\x17'
    }
  }

  return null
}

function isTerminalFindShortcut(
  event: Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'key' | 'metaKey'>,
): boolean {
  if (event.altKey) {
    return false
  }

  if (!(event.metaKey || event.ctrlKey)) {
    return false
  }

  return event.key.toLowerCase() === 'f'
}

export async function copyTextToClipboard(text: string): Promise<void> {
  if (text.length === 0) {
    return
  }

  try {
    await navigator.clipboard.writeText(text)
    return
  } catch {
    // Fall back to execCommand for Electron environments where Clipboard API is unavailable.
  }

  if (typeof document === 'undefined' || typeof document.execCommand !== 'function') {
    return
  }

  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', 'true')
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  textarea.style.pointerEvents = 'none'
  textarea.style.top = '0'
  textarea.style.left = '0'

  const activeElement =
    document.activeElement instanceof HTMLElement ? document.activeElement : null
  document.body.append(textarea)
  textarea.focus()
  textarea.select()

  try {
    document.execCommand('copy')
  } finally {
    textarea.remove()
    activeElement?.focus()
  }
}

export async function readTextFromClipboard(): Promise<string> {
  if (
    typeof window !== 'undefined' &&
    typeof window.opencoveApi?.clipboard?.readText === 'function'
  ) {
    try {
      return await window.opencoveApi.clipboard.readText()
    } catch {
      // Fall through to the browser Clipboard API.
    }
  }

  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof navigator.clipboard.readText !== 'function'
  ) {
    return ''
  }

  try {
    return await navigator.clipboard.readText()
  } catch {
    return ''
  }
}

export async function pasteTextFromClipboard({
  isBracketedPasteMode = () => false,
  writePastePayload,
  readClipboardText = readTextFromClipboard,
}: {
  isBracketedPasteMode?: () => boolean
  writePastePayload: (data: string) => void
  readClipboardText?: () => Promise<string> | string
}): Promise<void> {
  const text = await readClipboardText()
  if (text.length > 0) {
    writePastePayload(formatTerminalPaste(text, isBracketedPasteMode()))
  }
}

export function formatTerminalPaste(text: string, isBracketedPasteMode: boolean): string {
  const normalizedText = text.replace(/\r?\n/g, '\r')
  return isBracketedPasteMode ? `\u001b[200~${normalizedText}\u001b[201~` : normalizedText
}

export function handleTerminalCustomKeyEvent({
  copySelectedText = copyTextToClipboard,
  event,
  pasteClipboardText = pasteTextFromClipboard,
  onOpenFind,
  writePastePayload,
  platformInfo,
  ptyWriteQueue,
  isBracketedPasteMode,
  terminal,
}: {
  copySelectedText?: (text: string) => Promise<void> | void
  event: KeyboardEvent
  pasteClipboardText?: (
    options: Pick<
      Parameters<typeof pasteTextFromClipboard>[0],
      'isBracketedPasteMode' | 'writePastePayload'
    >,
  ) => Promise<void> | void
  onOpenFind?: () => void
  writePastePayload?: (data: string) => void
  platformInfo?: PlatformInfo
  ptyWriteQueue: PtyWriteQueue
  isBracketedPasteMode?: () => boolean
  terminal: TerminalClipboardController
}): boolean {
  const consumeKeyInput = (data: string): false => {
    // Returning false only skips xterm processing; native textarea edits would corrupt IME offsets.
    event.preventDefault()
    if (event.type === 'keydown') {
      ptyWriteQueue.enqueue(data)
      ptyWriteQueue.flush()
    }
    return false
  }

  if (
    event.key === 'Enter' &&
    event.shiftKey &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey
  ) {
    return consumeKeyInput('\u001b\r')
  }

  if (event.type === 'keydown') {
    const macRemap = getMacKeyboardRemap(event, platformInfo)
    if (macRemap !== null) {
      return consumeKeyInput(macRemap)
    }
  }

  if (event.type === 'keydown' && isTerminalFindShortcut(event)) {
    event.preventDefault()
    event.stopPropagation()
    onOpenFind?.()
    return false
  }

  if (
    event.type === 'keydown' &&
    (isWindowsTerminalPasteShortcut(event, platformInfo) ||
      isMacTerminalPasteShortcut(event, platformInfo) ||
      isLinuxTerminalPasteShortcut(event, platformInfo))
  ) {
    event.preventDefault()
    event.stopPropagation()
    void pasteClipboardText({
      isBracketedPasteMode,
      writePastePayload:
        writePastePayload ??
        (data => {
          ptyWriteQueue.enqueue(data)
          ptyWriteQueue.flush()
        }),
    })
    return false
  }

  if (
    event.type !== 'keydown' ||
    (!isWindowsTerminalCopyShortcut(event, platformInfo) &&
      !isLinuxTerminalCopyShortcut(event, platformInfo))
  ) {
    return true
  }

  if (!terminal.hasSelection()) {
    return true
  }

  const selection = terminal.getSelection()
  if (selection.length === 0) {
    return true
  }

  event.preventDefault()
  event.stopPropagation()
  void copySelectedText(selection)
  return false
}

export function createPtyWriteQueue(write: (payload: PtyWritePayload) => Promise<void>): {
  enqueue: (data: string, encoding?: PtyWriteEncoding) => void
  flush: () => void
  whenIdle: () => Promise<void>
  dispose: () => void
} {
  let isDisposed = false
  const pendingWrites: PtyWritePayload[] = []
  let pendingWrite: Promise<void> | null = null
  let idleWaiters: Array<() => void> = []

  const settleIdleWaiters = (): void => {
    if (pendingWrite || pendingWrites.length > 0) {
      return
    }
    const waiters = idleWaiters
    idleWaiters = []
    waiters.forEach(resolve => resolve())
  }

  const takeNextPayload = (): PtyWritePayload | null => {
    const firstPayload = pendingWrites.shift()
    if (!firstPayload) {
      return null
    }

    let data = firstPayload.data
    while (pendingWrites.length > 0 && pendingWrites[0]?.encoding === firstPayload.encoding) {
      data += pendingWrites.shift()?.data ?? ''
    }

    return {
      data,
      encoding: firstPayload.encoding,
    }
  }

  const flush = () => {
    if (isDisposed || pendingWrite) {
      return
    }

    const nextPayload = takeNextPayload()
    if (!nextPayload) {
      settleIdleWaiters()
      return
    }

    pendingWrite = write(nextPayload)
      .catch(() => undefined)
      .finally(() => {
        pendingWrite = null
        flush()
      })
  }

  return {
    enqueue: (data, encoding = 'utf8') => {
      if (isDisposed || data.length === 0) {
        return
      }

      pendingWrites.push({ data, encoding })
    },
    flush,
    whenIdle: async () => {
      if (!pendingWrite && pendingWrites.length === 0) {
        return
      }
      await new Promise<void>(resolve => {
        idleWaiters.push(resolve)
      })
    },
    dispose: () => {
      isDisposed = true
      pendingWrites.length = 0
      pendingWrite = null
      settleIdleWaiters()
    },
  }
}
