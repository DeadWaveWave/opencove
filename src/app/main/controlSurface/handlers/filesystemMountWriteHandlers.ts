import {
  filesystemCreateDirectoryInMountOperation,
  filesystemDeleteEntryInMountOperation,
  filesystemCopyEntryInMountOperation,
  filesystemMoveEntryInMountOperation,
  filesystemRenameEntryInMountOperation,
} from '../../../../shared/contracts/controlSurface/operations/domains/filesystem'
import { filesystemWriteFileTextInMountOperation } from '../../../../shared/contracts/controlSurface/operations/domains/filesystem'
import { registerOperation } from '../registerOperation'
import { assertRemoteMutationCapabilities } from './filesystemMutationCapabilities'
import type { FileSystemPort } from '../../../../contexts/filesystem/application'
import {
  copyEntryUseCase,
  createDirectoryUseCase,
  deleteEntryUseCase,
  moveEntryUseCase,
  renameEntryUseCase,
  writeFileTextUseCase,
} from '../../../../contexts/filesystem/application'
import type {
  CopyEntryInput,
  CreateDirectoryInput,
  DeleteEntryInput,
  MoveEntryInput,
  RenameEntryInput,
  WriteFileTextInput,
} from '../../../../shared/contracts/dto'
import type { ControlSurface } from '../controlSurface'
import type { WorkerTopologyStore } from '../topology/topologyStore'
import { fencedMountHandler, invokeRemoteValue } from './filesystemMountSupport'
export function registerFilesystemMountWriteHandlers(
  controlSurface: ControlSurface,
  deps: {
    port: FileSystemPort
    topology: WorkerTopologyStore
    assertApprovedUri: (uri: string, debugMessage: string) => Promise<void>
    deleteEntry?: (uri: string) => Promise<void>
  },
): void {
  const deleteEntry =
    deps.deleteEntry ??
    (async (uri: string): Promise<void> => {
      await deleteEntryUseCase(deps.port, { uri })
    })

  registerOperation(controlSurface, filesystemWriteFileTextInMountOperation, {
    handle: fencedMountHandler(
      deps,
      filesystemWriteFileTextInMountOperation.id,
      async (ctx, { target, input }): Promise<void> => {
        if (target.endpointId === 'local') {
          ctx.assertActive?.()
          await writeFileTextUseCase(deps.port, input satisfies WriteFileTextInput)
          return
        }

        if (input.overwrite !== undefined) {
          await assertRemoteMutationCapabilities(deps.topology, target.endpointId)
        }
        ctx.assertActive?.()
        await invokeRemoteValue<void>({
          assertActive: ctx.assertActive,
          topology: deps.topology,
          endpointId: target.endpointId,
          kind: 'command',
          id: 'filesystem.writeFileText',
          payload: {
            uri: input.uri,
            content: input.content,
            overwrite: input.overwrite,
          } satisfies WriteFileTextInput,
        })
      },
    ),
    defaultErrorCode: 'common.unexpected',
  })

  registerOperation(controlSurface, filesystemCreateDirectoryInMountOperation, {
    handle: fencedMountHandler(
      deps,
      filesystemCreateDirectoryInMountOperation.id,
      async (ctx, { target, input }): Promise<void> => {
        if (target.endpointId === 'local') {
          ctx.assertActive?.()
          await createDirectoryUseCase(deps.port, input satisfies CreateDirectoryInput)
          return
        }

        ctx.assertActive?.()
        await invokeRemoteValue<void>({
          assertActive: ctx.assertActive,
          topology: deps.topology,
          endpointId: target.endpointId,
          kind: 'command',
          id: 'filesystem.createDirectory',
          payload: { uri: input.uri } satisfies CreateDirectoryInput,
        })
      },
    ),
    defaultErrorCode: 'common.unexpected',
  })

  registerOperation(controlSurface, filesystemDeleteEntryInMountOperation, {
    handle: fencedMountHandler(
      deps,
      filesystemDeleteEntryInMountOperation.id,
      async (ctx, { target, input }): Promise<void> => {
        if (target.endpointId === 'local') {
          ctx.assertActive?.()
          if (input.recursive !== undefined) {
            await deleteEntryUseCase(deps.port, input)
          } else {
            await deleteEntry(input.uri)
          }
          return
        }

        if (input.recursive !== undefined) {
          await assertRemoteMutationCapabilities(deps.topology, target.endpointId)
        }
        ctx.assertActive?.()
        await invokeRemoteValue<void>({
          assertActive: ctx.assertActive,
          topology: deps.topology,
          endpointId: target.endpointId,
          kind: 'command',
          id: 'filesystem.deleteEntry',
          payload: { uri: input.uri, recursive: input.recursive } satisfies DeleteEntryInput,
        })
      },
    ),
    defaultErrorCode: 'common.unexpected',
  })

  registerOperation(controlSurface, filesystemCopyEntryInMountOperation, {
    handle: fencedMountHandler(
      deps,
      filesystemCopyEntryInMountOperation.id,
      async (ctx, { target, input }): Promise<void> => {
        if (target.endpointId === 'local') {
          ctx.assertActive?.()
          await copyEntryUseCase(deps.port, input satisfies CopyEntryInput)
          return
        }

        ctx.assertActive?.()
        await invokeRemoteValue<void>({
          assertActive: ctx.assertActive,
          topology: deps.topology,
          endpointId: target.endpointId,
          kind: 'command',
          id: 'filesystem.copyEntry',
          payload: {
            sourceUri: input.sourceUri,
            targetUri: input.targetUri,
          } satisfies CopyEntryInput,
        })
      },
    ),
    defaultErrorCode: 'common.unexpected',
  })

  registerOperation(controlSurface, filesystemMoveEntryInMountOperation, {
    handle: fencedMountHandler(
      deps,
      filesystemMoveEntryInMountOperation.id,
      async (ctx, { target, input }): Promise<void> => {
        if (target.endpointId === 'local') {
          ctx.assertActive?.()
          await moveEntryUseCase(deps.port, input satisfies MoveEntryInput)
          return
        }

        ctx.assertActive?.()
        await invokeRemoteValue<void>({
          assertActive: ctx.assertActive,
          topology: deps.topology,
          endpointId: target.endpointId,
          kind: 'command',
          id: 'filesystem.moveEntry',
          payload: {
            sourceUri: input.sourceUri,
            targetUri: input.targetUri,
          } satisfies MoveEntryInput,
        })
      },
    ),
    defaultErrorCode: 'common.unexpected',
  })

  registerOperation(controlSurface, filesystemRenameEntryInMountOperation, {
    handle: fencedMountHandler(
      deps,
      filesystemRenameEntryInMountOperation.id,
      async (ctx, { target, input }): Promise<void> => {
        if (target.endpointId === 'local') {
          ctx.assertActive?.()
          await renameEntryUseCase(deps.port, input satisfies RenameEntryInput)
          return
        }

        ctx.assertActive?.()
        await invokeRemoteValue<void>({
          assertActive: ctx.assertActive,
          topology: deps.topology,
          endpointId: target.endpointId,
          kind: 'command',
          id: 'filesystem.renameEntry',
          payload: {
            sourceUri: input.sourceUri,
            targetUri: input.targetUri,
          } satisfies RenameEntryInput,
        })
      },
    ),
    defaultErrorCode: 'common.unexpected',
  })
}
