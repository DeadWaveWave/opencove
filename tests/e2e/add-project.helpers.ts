import path from 'node:path'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { IPC_CHANNELS } from '../../src/shared/contracts/ipc'

/** "Add project", in the sidebar or, while there is no project yet, on the first-run screen. */
export function addProjectButton(page: Page): Locator {
  return page.getByTestId(/^(workspace-sidebar|first-run)-add-project$/)
}

/** The person picks this folder in the system's folder dialog, or closes it (null). */
export async function answerFolderDialog(
  electronApp: ElectronApplication,
  folder: string | null,
): Promise<void> {
  await electronApp.evaluate(
    ({ ipcMain }, { channel, value }) => {
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, () => ({ __opencoveIpcEnvelope: true, ok: true, value }))
    },
    {
      channel: IPC_CHANNELS.workspaceSelectDirectory,
      value: folder && { id: 'picked-folder', name: path.basename(folder), path: folder },
    },
  )
}
