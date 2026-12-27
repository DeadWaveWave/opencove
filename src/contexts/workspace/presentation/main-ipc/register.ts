import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { app, clipboard, dialog, ipcMain } from 'electron'
import { IPC_CHANNELS } from '../../../../shared/contracts/ipc'
import type {
  CopyWorkspacePathInput,
  DeleteCanvasImageInput,
  EnsureDirectoryInput,
  ListWorkspacePathOpenersInput,
  ListWorkspacePathOpenersResult,
  OpenWorkspacePathInput,
  ReadCanvasImageInput,
  ReadCanvasImageResult,
  ReadOpenTargetsResult,
  WorkspaceDirectory,
  WriteCanvasImageInput,
  WriteOpenTargetsInput,
  WorkspacePathOpenerId,
  WriteOpenTargetsResult,
} from '../../../../shared/contracts/dto'
import type { IpcRegistrationDisposable } from '../../../../app/main/ipc/types'
import { registerHandledIpc } from '../../../../platform/ipc/registerHandledIpc'
import type { ApprovedWorkspaceStore } from '../../infrastructure/approval/ApprovedWorkspaceStore'
import {
  normalizeCopyWorkspacePathPayload,
  normalizeDeleteCanvasImagePayload,
  normalizeReadCanvasImagePayload,
  normalizeEnsureDirectoryPayload,
  normalizeListWorkspacePathOpenersPayload,
  normalizeOpenWorkspacePathPayload,
  normalizeWriteCanvasImagePayload,
} from './validate'
import { createAppError } from '../../../../shared/errors/appError'
import type { WorkspacePathOpenerPort } from '../../application/pathOpeners/WorkspacePathOpenerPort'
import {
  createOpenTargetStore,
  type OpenTargetStore,
} from '../../infrastructure/openers/OpenTargetStore'
import {
  listCustomPathOpeners,
  runOpenTarget,
} from '../../infrastructure/openers/customOpenTargetRunner'
import { parseCustomOpenerId, validateOpenTargets } from '../../domain/openTarget'
import { assertDesktopSender } from '../../../../app/main/ipc/assertDesktopSender'

const CANVAS_IMAGE_STORE_DIRECTORY_NAME = 'canvas-images'

function resolveCanvasImageStoreDir(): string {
  return resolve(app.getPath('userData'), CANVAS_IMAGE_STORE_DIRECTORY_NAME)
}

function resolveCanvasImageAssetPath(assetId: string): string {
  return resolve(resolveCanvasImageStoreDir(), assetId)
}

export interface WorkspaceIpcOptions {
  /**
   * Whether a Space (by its mount, null for a Space without one) lives on this computer and the
   * given folders lie inside it. Custom Open in targets are listed and run only for such Spaces.
   * The default knows no mount, so a mounted Space is treated as remote.
   */
  isSpaceLocal?: (mountId: string | null, paths: string[]) => Promise<boolean>
}

export function registerWorkspaceIpcHandlers(
  approvedWorkspaces: ApprovedWorkspaceStore,
  pathOpeners: WorkspacePathOpenerPort,
  openTargets: OpenTargetStore = createOpenTargetStore(),
  options: WorkspaceIpcOptions = {},
): IpcRegistrationDisposable {
  const isSpaceLocal = async (
    mountId: string | null | undefined,
    paths: string[],
  ): Promise<boolean> => {
    try {
      return await (options.isSpaceLocal ?? (async id => id === null))(mountId ?? null, paths)
    } catch {
      // Cannot tell where the Space is: it gets no custom targets.
      return false
    }
  }

  registerHandledIpc(
    IPC_CHANNELS.workspaceSelectDirectory,
    async (): Promise<WorkspaceDirectory | null> => {
      if (process.env.NODE_ENV === 'test' && process.env.OPENCOVE_TEST_WORKSPACE) {
        const testWorkspacePath = resolve(process.env.OPENCOVE_TEST_WORKSPACE)
        await approvedWorkspaces.registerRoot(testWorkspacePath)
        return {
          id: crypto.randomUUID(),
          name: basename(testWorkspacePath),
          path: testWorkspacePath,
        }
      }

      const result = await dialog.showOpenDialog({
        properties: ['openDirectory'],
      })

      if (result.canceled || result.filePaths.length === 0) {
        return null
      }

      const workspacePath = result.filePaths[0]
      const pathChunks = workspacePath.split(/[\\/]/)
      const workspaceName = pathChunks[pathChunks.length - 1] || workspacePath

      await approvedWorkspaces.registerRoot(workspacePath)

      return {
        id: crypto.randomUUID(),
        name: workspaceName,
        path: workspacePath,
      }
    },
    { defaultErrorCode: 'workspace.select_directory_failed' },
  )

  registerHandledIpc(
    IPC_CHANNELS.workspaceEnsureDirectory,
    async (_event, payload: EnsureDirectoryInput) => {
      const normalized = normalizeEnsureDirectoryPayload(payload)

      const isApproved = await approvedWorkspaces.isPathApproved(normalized.path)
      if (!isApproved) {
        throw createAppError('common.approved_path_required', {
          debugMessage: 'workspace:ensure-directory path is outside approved workspaces',
        })
      }

      await mkdir(normalized.path, { recursive: true })
    },
    { defaultErrorCode: 'workspace.ensure_directory_failed' },
  )

  registerHandledIpc(
    IPC_CHANNELS.workspaceCopyPath,
    async (_event, payload: CopyWorkspacePathInput) => {
      const normalized = normalizeCopyWorkspacePathPayload(payload)

      const isApproved = await approvedWorkspaces.isPathApproved(normalized.path)
      if (!isApproved) {
        throw createAppError('common.approved_path_required', {
          debugMessage: 'workspace:copy-path path is outside approved workspaces',
        })
      }

      await clipboard.writeText(normalized.path)
    },
    { defaultErrorCode: 'workspace.copy_path_failed' },
  )

  registerHandledIpc(
    IPC_CHANNELS.workspaceListPathOpeners,
    async (
      event,
      payload?: ListWorkspacePathOpenersInput,
    ): Promise<ListWorkspacePathOpenersResult> => {
      const input = normalizeListWorkspacePathOpenersPayload(payload)
      const builtIn = await pathOpeners.listAvailable()
      if (!input.path) {
        return { openers: builtIn }
      }

      // Asking for the custom names of a folder is for the desktop app's own window only.
      assertDesktopSender(event)
      if (
        !(await approvedWorkspaces.isPathApproved(input.path)) ||
        !(await isSpaceLocal(input.mountId, [input.path]))
      ) {
        return { openers: builtIn }
      }

      let targets: Awaited<ReturnType<OpenTargetStore['read']>>['targets']
      try {
        targets = (await openTargets.read()).targets
      } catch {
        // An unreadable list offers no custom targets; Settings says why.
        return { openers: builtIn }
      }
      const custom = await listCustomPathOpeners(targets, {
        path: input.path,
        projectRoot: input.projectRoot,
      })
      return { openers: [...builtIn, ...custom] }
    },
    { defaultErrorCode: 'workspace.list_path_openers_failed' },
  )

  registerHandledIpc(
    IPC_CHANNELS.workspaceOpenPath,
    async (event, payload: OpenWorkspacePathInput) => {
      const normalized = normalizeOpenWorkspacePathPayload(payload)

      const isApproved = await approvedWorkspaces.isPathApproved(normalized.path)
      if (!isApproved) {
        throw createAppError('common.approved_path_required', {
          debugMessage: 'workspace:open-path path is outside approved workspaces',
        })
      }

      const customTargetId = parseCustomOpenerId(normalized.openerId)
      if (customTargetId === null) {
        await pathOpeners.open(normalized.path, normalized.openerId as WorkspacePathOpenerId)
        return
      }

      // A stored definition runs only for the desktop app's own main frame, by id.
      assertDesktopSender(event)
      if (
        !(await isSpaceLocal(
          normalized.mountId,
          normalized.projectRoot === undefined
            ? [normalized.path]
            : [normalized.path, normalized.projectRoot],
        ))
      ) {
        throw createAppError('common.approved_path_required', {
          debugMessage: 'workspace:open-path custom targets run only for Spaces on this computer',
        })
      }
      if (
        normalized.projectRoot !== undefined &&
        !(await approvedWorkspaces.isPathApproved(normalized.projectRoot))
      ) {
        throw createAppError('common.approved_path_required', {
          debugMessage: 'workspace:open-path projectRoot is outside approved workspaces',
        })
      }

      const target = (await openTargets.read()).targets.find(
        candidate => candidate.id === customTargetId && candidate.enabled,
      )
      if (!target) {
        throw new Error('Unsupported path opener')
      }

      await runOpenTarget(target, { path: normalized.path, projectRoot: normalized.projectRoot })
    },
    { defaultErrorCode: 'workspace.open_path_failed' },
  )

  registerHandledIpc(
    IPC_CHANNELS.workspaceReadOpenTargets,
    async (event): Promise<ReadOpenTargetsResult> => {
      assertDesktopSender(event)
      return await openTargets.read()
    },
    { defaultErrorCode: 'workspace.open_path_failed' },
  )

  registerHandledIpc(
    IPC_CHANNELS.workspaceWriteOpenTargets,
    async (event, payload: WriteOpenTargetsInput): Promise<WriteOpenTargetsResult> => {
      // The only writer of executable definitions: the desktop app's own Settings page.
      assertDesktopSender(event)
      const validated = validateOpenTargets(
        typeof payload === 'object' && payload !== null ? payload.targets : undefined,
      )
      if (!validated.ok) {
        return validated
      }

      await openTargets.write(validated.targets)
      return { ok: true, targets: validated.targets }
    },
    { defaultErrorCode: 'workspace.open_path_failed' },
  )

  registerHandledIpc(
    IPC_CHANNELS.workspaceWriteCanvasImage,
    async (_event, payload: WriteCanvasImageInput): Promise<void> => {
      const normalized = normalizeWriteCanvasImagePayload(payload)
      const storeDir = resolveCanvasImageStoreDir()
      await mkdir(storeDir, { recursive: true })

      const targetPath = resolveCanvasImageAssetPath(normalized.assetId)
      const tempPath = `${targetPath}.tmp-${crypto.randomUUID()}`

      try {
        await writeFile(tempPath, Buffer.from(normalized.bytes))
        await rename(tempPath, targetPath)
      } finally {
        await rm(tempPath, { force: true }).catch(() => undefined)
      }
    },
    { defaultErrorCode: 'workspace.canvas_image_write_failed' },
  )

  registerHandledIpc(
    IPC_CHANNELS.workspaceReadCanvasImage,
    async (_event, payload: ReadCanvasImageInput): Promise<ReadCanvasImageResult | null> => {
      const normalized = normalizeReadCanvasImagePayload(payload)
      const targetPath = resolveCanvasImageAssetPath(normalized.assetId)

      try {
        const bytes = await readFile(targetPath)
        return { bytes }
      } catch (error) {
        const code = (error as NodeJS.ErrnoException | undefined)?.code
        if (code === 'ENOENT') {
          return null
        }

        throw error
      }
    },
    { defaultErrorCode: 'workspace.canvas_image_read_failed' },
  )

  registerHandledIpc(
    IPC_CHANNELS.workspaceDeleteCanvasImage,
    async (_event, payload: DeleteCanvasImageInput): Promise<void> => {
      const normalized = normalizeDeleteCanvasImagePayload(payload)
      const targetPath = resolveCanvasImageAssetPath(normalized.assetId)
      await rm(targetPath, { force: true })
    },
    { defaultErrorCode: 'workspace.canvas_image_delete_failed' },
  )

  return {
    dispose: () => {
      ipcMain.removeHandler(IPC_CHANNELS.workspaceSelectDirectory)
      ipcMain.removeHandler(IPC_CHANNELS.workspaceEnsureDirectory)
      ipcMain.removeHandler(IPC_CHANNELS.workspaceCopyPath)
      ipcMain.removeHandler(IPC_CHANNELS.workspaceListPathOpeners)
      ipcMain.removeHandler(IPC_CHANNELS.workspaceOpenPath)
      ipcMain.removeHandler(IPC_CHANNELS.workspaceReadOpenTargets)
      ipcMain.removeHandler(IPC_CHANNELS.workspaceWriteOpenTargets)
      ipcMain.removeHandler(IPC_CHANNELS.workspaceWriteCanvasImage)
      ipcMain.removeHandler(IPC_CHANNELS.workspaceReadCanvasImage)
      ipcMain.removeHandler(IPC_CHANNELS.workspaceDeleteCanvasImage)
    },
  }
}
