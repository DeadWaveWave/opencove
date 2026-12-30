import type { Terminal } from '@xterm/xterm'
import type { TerminalDiagnosticsLogInput } from '@shared/contracts/dto'
import { parseTerminalCommandInput, type TerminalCommandInputState } from './commandInput'
import { createPtyWriteQueue, handleTerminalCustomKeyEvent } from './inputBridge'
import { isAutomaticTerminalReply } from './inputClassification'
import { createTerminalInputModeTracker } from './terminalInputModes'
import { hasRecentTerminalUserInteraction } from './userInteractionWindow'
import { createTerminalClipboardHandler } from './terminalClipboard'
import { createTerminalInputOrder } from './terminalInputOrder'
import { onTerminalLiveInput } from './terminalReplayGate'

export interface RuntimeTerminalInputBridge {
  ptyWriteQueue: ReturnType<typeof createPtyWriteQueue>
  handlePtyOutputChunk: (data: string) => void
  hydratePtyOutputSnapshot: (data: string) => void
  releaseBufferedUserInput: () => void
  enableTerminalDataForwarding: () => void
  dispose: () => void
}

function formatInputHeadHex(value: string, limit = 12): string {
  const chars = Array.from(value).slice(0, limit)
  return chars
    .map(char => {
      const codePoint = char.codePointAt(0)
      if (codePoint === undefined) {
        return ''
      }
      return codePoint.toString(16).padStart(2, '0')
    })
    .filter(Boolean)
    .join(' ')
}

export function createRuntimeTerminalInputBridge({
  terminal,
  terminalProvider = null,
  getTerminalProvider,
  sessionId,
  openTerminalFind,
  onCommandRunRef,
  onAgentOverlayExitRef,
  commandInputStateRef,
  suppressPtyResizeRef,
  syncTerminalSize,
  shouldGateInitialUserInput,
  pendingUserInputBufferRef,
  recentUserInteractionAtRef,
  inputDiagnosticsEnabled,
  terminalDiagnostics,
}: {
  terminal: Terminal
  terminalProvider?: string | null
  getTerminalProvider?: () => string | null
  sessionId: string
  openTerminalFind: () => void
  onCommandRunRef: { current: ((command: string, startedAtMs: number) => void) | undefined }
  onAgentOverlayExitRef: { current: (() => void) | undefined }
  commandInputStateRef: { current: TerminalCommandInputState }
  suppressPtyResizeRef: { current: boolean }
  syncTerminalSize: () => void
  shouldGateInitialUserInput: boolean
  pendingUserInputBufferRef: {
    current: Array<{ data: string; encoding: 'utf8' | 'binary' }>
  }
  recentUserInteractionAtRef: { current: number }
  inputDiagnosticsEnabled: boolean
  terminalDiagnostics: {
    log: (event: string, details?: TerminalDiagnosticsLogInput['details']) => void
  }
}): RuntimeTerminalInputBridge {
  const ptyWriteQueue = createPtyWriteQueue(async ({ data, encoding }) => {
    if (inputDiagnosticsEnabled) {
      terminalDiagnostics.log('pty-write', {
        encoding,
        dataLength: data.length,
        dataStartsWithEsc: data.startsWith('\u001b'),
        dataHeadHex: formatInputHeadHex(data),
      })
    }

    try {
      await window.opencoveApi.pty.write({
        sessionId,
        data,
        ...(encoding === 'binary' ? { encoding } : {}),
      })
    } catch (error) {
      if (inputDiagnosticsEnabled) {
        terminalDiagnostics.log('pty-write-error', {
          encoding,
          dataLength: data.length,
          message: error instanceof Error ? error.message : String(error),
        })
      }
      throw error
    }
  })

  const inputOrder = createTerminalInputOrder()
  const deliverInOrder = (data: string, deliver: () => void): void => {
    // A program that asked the terminal a question must not wait for the user's clipboard.
    if (isAutomaticTerminalReply(data)) {
      deliver()
      return
    }
    inputOrder.push(deliver)
  }

  let isBufferedUserInputGateOpen = !shouldGateInitialUserInput
  let shouldForwardTerminalData = false
  let isDisposed = false
  const inputModeTracker = createTerminalInputModeTracker({
    onAlternateScreenExit: () => onAgentOverlayExitRef.current?.(),
  })

  const bufferUserInput = (data: string, encoding: 'utf8' | 'binary'): void => {
    if (data.length === 0) {
      return
    }

    if (
      data.startsWith('\u001b') &&
      !hasRecentTerminalUserInteraction(recentUserInteractionAtRef)
    ) {
      return
    }

    pendingUserInputBufferRef.current.push({ data, encoding })
  }

  const flushBufferedUserInput = (): void => {
    if (pendingUserInputBufferRef.current.length === 0) {
      return
    }

    const bufferedInput = [...pendingUserInputBufferRef.current]
    pendingUserInputBufferRef.current.length = 0
    bufferedInput.forEach(entry => {
      ptyWriteQueue.enqueue(entry.data, entry.encoding)
    })
    ptyWriteQueue.flush()
  }

  const forwardAutomaticTerminalReply = (data: string, encoding: 'utf8' | 'binary'): boolean => {
    if (!data.startsWith('\u001b') || !isAutomaticTerminalReply(data)) {
      return false
    }

    ptyWriteQueue.enqueue(data, encoding)
    ptyWriteQueue.flush()
    return true
  }

  const parseCommandInput = (data: string): string[] => {
    const parsed = parseTerminalCommandInput(data, commandInputStateRef.current)
    commandInputStateRef.current = parsed.nextState
    return parsed.commands
  }

  const forwardAcceptedUtf8UserInput = (data: string): void => {
    const commands = parseCommandInput(data)
    const commandStartedAtMs = Date.now()
    const interruptOverlayExit = data.includes('\u0003') ? onAgentOverlayExitRef.current : undefined
    ptyWriteQueue.enqueue(data)
    ptyWriteQueue.flush()
    if (commands.length > 0 || interruptOverlayExit) {
      void ptyWriteQueue.whenIdle().then(() => {
        if (isDisposed) {
          return
        }
        if (interruptOverlayExit && onAgentOverlayExitRef.current === interruptOverlayExit) {
          interruptOverlayExit()
        }
        commands.forEach(command => onCommandRunRef.current?.(command, commandStartedAtMs))
      })
    }
  }

  const forwardUtf8UserInput = (data: string): void => {
    if (!isBufferedUserInputGateOpen) {
      if (forwardAutomaticTerminalReply(data, 'utf8')) {
        return
      }

      if (
        data.startsWith('\u001b') &&
        !hasRecentTerminalUserInteraction(recentUserInteractionAtRef)
      ) {
        if (inputDiagnosticsEnabled) {
          terminalDiagnostics.log('xterm-onData-dropped', {
            reason: 'esc-before-input-gate-open',
            dataLength: data.length,
            dataHeadHex: formatInputHeadHex(data),
          })
        }
        return
      }

      bufferUserInput(data, 'utf8')
      return
    }

    if (!shouldForwardTerminalData) {
      if (forwardAutomaticTerminalReply(data, 'utf8')) {
        return
      }

      if (data.startsWith('\u001b')) {
        if (
          shouldGateInitialUserInput ||
          hasRecentTerminalUserInteraction(recentUserInteractionAtRef)
        ) {
          bufferUserInput(data, 'utf8')
          return
        }

        if (inputDiagnosticsEnabled) {
          terminalDiagnostics.log('xterm-onData-dropped', {
            reason: 'esc-during-hydration',
            dataLength: data.length,
            dataHeadHex: formatInputHeadHex(data),
          })
        }
        return
      }

      forwardAcceptedUtf8UserInput(data)
      return
    }

    forwardAcceptedUtf8UserInput(data)
  }

  const handleClipboard = createTerminalClipboardHandler({
    provider: terminalProvider,
    getProvider: getTerminalProvider,
    platform: window.opencoveApi?.meta?.platform ?? navigator.platform,
    write: forwardUtf8UserInput,
    isBracketedPasteMode: inputModeTracker.isBracketedPasteMode,
    isDisposed: () => isDisposed,
    inputOrder,
  })
  terminal.attachCustomKeyEventHandler(event =>
    handleClipboard(event)
      ? false
      : handleTerminalCustomKeyEvent({
          event,
          ptyWriteQueue: {
            enqueue: data => inputOrder.push(() => ptyWriteQueue.enqueue(data)),
            flush: () => inputOrder.push(ptyWriteQueue.flush),
          },
          terminal,
          isBracketedPasteMode: inputModeTracker.isBracketedPasteMode,
          writePastePayload: forwardUtf8UserInput,
          onOpenFind: openTerminalFind,
        }),
  )

  const handleTerminalData = (data: string): void => {
    if (suppressPtyResizeRef.current) {
      suppressPtyResizeRef.current = false
      syncTerminalSize()
    }

    if (inputDiagnosticsEnabled) {
      terminalDiagnostics.log('xterm-onData', {
        dataLength: data.length,
        dataStartsWithEsc: data.startsWith('\u001b'),
        dataHeadHex: formatInputHeadHex(data),
        shouldForwardTerminalData,
        inputGateOpen: isBufferedUserInputGateOpen,
      })
    }

    deliverInOrder(data, () => forwardUtf8UserInput(data))
  }

  const handleTerminalBinary = (data: string): void => {
    if (suppressPtyResizeRef.current) {
      suppressPtyResizeRef.current = false
      syncTerminalSize()
    }

    if (inputDiagnosticsEnabled) {
      terminalDiagnostics.log('xterm-onBinary', {
        dataLength: data.length,
        dataStartsWithEsc: data.startsWith('\u001b'),
        dataHeadHex: formatInputHeadHex(data),
        shouldForwardTerminalData,
        inputGateOpen: isBufferedUserInputGateOpen,
      })
    }

    deliverInOrder(data, () => forwardBinaryUserInput(data))
  }

  const forwardBinaryUserInput = (data: string): void => {
    if (!isBufferedUserInputGateOpen) {
      if (forwardAutomaticTerminalReply(data, 'binary')) {
        return
      }

      if (
        data.startsWith('\u001b') &&
        !hasRecentTerminalUserInteraction(recentUserInteractionAtRef)
      ) {
        if (inputDiagnosticsEnabled) {
          terminalDiagnostics.log('xterm-onBinary-dropped', {
            reason: 'esc-before-input-gate-open',
            dataLength: data.length,
            dataHeadHex: formatInputHeadHex(data),
          })
        }
        return
      }

      bufferUserInput(data, 'binary')
      return
    }

    if (!shouldForwardTerminalData) {
      if (forwardAutomaticTerminalReply(data, 'binary')) {
        return
      }

      if (data.startsWith('\u001b')) {
        if (
          shouldGateInitialUserInput ||
          hasRecentTerminalUserInteraction(recentUserInteractionAtRef)
        ) {
          bufferUserInput(data, 'binary')
          return
        }

        if (inputDiagnosticsEnabled) {
          terminalDiagnostics.log('xterm-onBinary-dropped', {
            reason: 'esc-during-hydration',
            dataLength: data.length,
            dataHeadHex: formatInputHeadHex(data),
          })
        }
        return
      }

      ptyWriteQueue.enqueue(data, 'binary')
      ptyWriteQueue.flush()
      return
    }

    ptyWriteQueue.enqueue(data, 'binary')
    ptyWriteQueue.flush()
  }

  // Replies xterm emits while parsing replayed history never arrive here.
  const inputDisposable = onTerminalLiveInput(terminal, {
    onData: handleTerminalData,
    onBinary: handleTerminalBinary,
  })

  return {
    ptyWriteQueue,
    handlePtyOutputChunk: inputModeTracker.handlePtyOutputChunk,
    hydratePtyOutputSnapshot: data => {
      inputModeTracker.handlePtyOutputChunk(data, { notifyAlternateScreenExit: false })
    },
    releaseBufferedUserInput: () => {
      isBufferedUserInputGateOpen = true
      flushBufferedUserInput()
    },
    enableTerminalDataForwarding: () => {
      shouldForwardTerminalData = true
    },
    dispose: () => {
      isDisposed = true
      inputDisposable.dispose()
      inputOrder.dispose()
      ptyWriteQueue.dispose()
    },
  }
}
