import { clipboard, ipcMain } from 'electron'
import { IPC_CHANNELS } from '../../../../shared/contracts/ipc'
import type {
  TerminalClipboardSnapshot,
  WriteClipboardTextInput,
} from '../../../../shared/contracts/dto'
import type { IpcRegistrationDisposable } from '../../../../app/main/ipc/types'
import { registerHandledIpc } from '../../../../shared/mainIpc/registerHandledIpc'
import { normalizeWriteClipboardTextPayload } from './validate'

// Electron 44 made the clipboard module asynchronous and removed readImage(); a native image is
// an entry whose MIME types include an image/* type.
async function clipboardHasImage(): Promise<boolean> {
  const items = await clipboard.read()
  return items.some(item => item.types.some(type => type.startsWith('image/')))
}

export function registerClipboardIpcHandlers(): IpcRegistrationDisposable {
  registerHandledIpc(
    IPC_CHANNELS.clipboardReadTerminalPaste,
    async (): Promise<TerminalClipboardSnapshot> => ({
      text: await clipboard.readText(),
      hasImage: await clipboardHasImage(),
    }),
    { defaultErrorCode: 'common.unexpected' },
  )
  registerHandledIpc(
    IPC_CHANNELS.clipboardReadText,
    async (): Promise<string> => await clipboard.readText(),
    { defaultErrorCode: 'common.unexpected' },
  )

  registerHandledIpc(
    IPC_CHANNELS.clipboardWriteText,
    async (_event, payload: WriteClipboardTextInput): Promise<void> => {
      const normalized = normalizeWriteClipboardTextPayload(payload)
      await clipboard.writeText(normalized.text)
    },
    { defaultErrorCode: 'common.unexpected' },
  )

  return {
    dispose: () => {
      ipcMain.removeHandler(IPC_CHANNELS.clipboardReadTerminalPaste)
      ipcMain.removeHandler(IPC_CHANNELS.clipboardReadText)
      ipcMain.removeHandler(IPC_CHANNELS.clipboardWriteText)
    },
  }
}
