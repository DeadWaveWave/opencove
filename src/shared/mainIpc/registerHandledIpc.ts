// Electron main-process only: wraps ipcMain.handle with the shared IpcInvokeResult envelope.
// Lives in shared so context main-ipc adapters and platform IPC can use it without importing src/app/main.
// Keep it out of src/shared/runtime, which the worker process shares and must stay Electron-free.
import { ipcMain } from 'electron'
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron'
import type { AppErrorCode } from '../contracts/dto'
import type { IpcChannel } from '../contracts/ipc'
import type { IpcInvokeResult } from '../contracts/ipc'
import { toAppErrorDescriptor } from '../errors/appError'

export function registerHandledIpc<
  TResult,
  TPayload = undefined,
  TEvent extends IpcMainInvokeEvent | IpcMainEvent = IpcMainInvokeEvent,
>(
  channel: IpcChannel,
  handler: (event: TEvent, payload: TPayload) => Promise<TResult> | TResult,
  options: { defaultErrorCode: AppErrorCode },
): void {
  ipcMain.handle(channel, async (event, payload): Promise<IpcInvokeResult<TResult>> => {
    try {
      const value = await handler(event as TEvent, payload as TPayload)
      return {
        __opencoveIpcEnvelope: true,
        ok: true,
        value,
      }
    } catch (error) {
      return {
        __opencoveIpcEnvelope: true,
        ok: false,
        error: toAppErrorDescriptor(error, options.defaultErrorCode),
      }
    }
  })
}
