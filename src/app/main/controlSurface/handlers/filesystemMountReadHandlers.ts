import { filesystemReadFileBytesInMountOperation } from '../../../../shared/contracts/controlSurface/operations/domains/filesystem'
import {
  filesystemReadDirectoryInMountOperation,
  filesystemReadFileTextInMountOperation,
  filesystemStatInMountOperation,
} from '../../../../shared/contracts/controlSurface/operations/domains/filesystem'
import { registerOperation } from '../registerOperation'
import type { FileSystemPort } from '../../../../contexts/filesystem/application'
import {
  readDirectoryUseCase,
  readFileBytesUseCase,
  readFileTextUseCase,
  statUseCase,
} from '../../../../contexts/filesystem/application'
import type {
  FileSystemStat,
  ReadDirectoryInput,
  ReadDirectoryResult,
  ReadFileBytesInput,
  ReadFileBytesResult,
  ReadFileTextInput,
  ReadFileTextResult,
  StatInput,
} from '../../../../shared/contracts/dto'
import { MAX_FILE_BYTES_IN_ANSWER } from '../../../../shared/contracts/controlSurface/fileContent'
import { normalizeReadFileBytesResult } from '../../../../shared/contracts/dto/filesystemBytes'
import type { ControlSurface } from '../controlSurface'
import type { ControlSurfaceContext } from '../types'
import type { WorkerTopologyStore } from '../topology/topologyStore'
import { fencedMountHandler, invokeRemoteValue } from './filesystemMountSupport'

/** A read of file content takes as long as its size asks for: it ends with its caller. */
const contentReadCaller = (ctx: ControlSurfaceContext) => ({
  signal: ctx.signal,
  assertActive: ctx.assertActive,
  onData: ctx.reportProgress,
})

export function registerFilesystemMountReadHandlers(
  controlSurface: ControlSurface,
  deps: {
    port: FileSystemPort
    topology: WorkerTopologyStore
    assertApprovedUri: (uri: string, debugMessage: string) => Promise<void>
  },
): void {
  registerOperation(controlSurface, filesystemReadFileBytesInMountOperation, {
    handle: fencedMountHandler(
      deps,
      filesystemReadFileBytesInMountOperation.id,
      async (ctx, { target, input }): Promise<ReadFileBytesResult> => {
        if (target.endpointId === 'local') {
          return await readFileBytesUseCase(deps.port, input satisfies ReadFileBytesInput, {
            maxBytes: MAX_FILE_BYTES_IN_ANSWER,
          })
        }

        const result = await invokeRemoteValue<unknown>({
          ...contentReadCaller(ctx),
          topology: deps.topology,
          endpointId: target.endpointId,
          kind: 'query',
          id: 'filesystem.readFileBytes',
          payload: { uri: input.uri } satisfies ReadFileBytesInput,
        })

        return normalizeReadFileBytesResult(result, 'filesystem.readFileBytes')
      },
    ),
    defaultErrorCode: 'filesystem.read_file_bytes_failed',
  })

  registerOperation(controlSurface, filesystemReadFileTextInMountOperation, {
    handle: fencedMountHandler(
      deps,
      filesystemReadFileTextInMountOperation.id,
      async (ctx, { target, input }): Promise<ReadFileTextResult> => {
        if (target.endpointId === 'local') {
          return await readFileTextUseCase(deps.port, input satisfies ReadFileTextInput)
        }

        return await invokeRemoteValue<ReadFileTextResult>({
          ...contentReadCaller(ctx),
          topology: deps.topology,
          endpointId: target.endpointId,
          kind: 'query',
          id: 'filesystem.readFileText',
          payload: { uri: input.uri, maxBytes: input.maxBytes } satisfies ReadFileTextInput,
        })
      },
    ),
    defaultErrorCode: 'common.unexpected',
  })

  registerOperation(controlSurface, filesystemStatInMountOperation, {
    handle: fencedMountHandler(
      deps,
      filesystemStatInMountOperation.id,
      async (_ctx, { target, input }): Promise<FileSystemStat> => {
        const stat =
          target.endpointId === 'local'
            ? await statUseCase(deps.port, input satisfies StatInput)
            : await invokeRemoteValue<FileSystemStat>({
                topology: deps.topology,
                endpointId: target.endpointId,
                kind: 'query',
                id: 'filesystem.stat',
                payload: { uri: input.uri } satisfies StatInput,
              })
        // The mount's spelling is the file's identity on the canvas, whichever one was asked.
        return { ...stat, uri: input.uri }
      },
    ),
    defaultErrorCode: 'common.unexpected',
  })

  registerOperation(controlSurface, filesystemReadDirectoryInMountOperation, {
    handle: fencedMountHandler(
      deps,
      filesystemReadDirectoryInMountOperation.id,
      async (_ctx, { target, input }): Promise<ReadDirectoryResult> => {
        if (target.endpointId === 'local') {
          return await readDirectoryUseCase(deps.port, input satisfies ReadDirectoryInput)
        }

        return await invokeRemoteValue<ReadDirectoryResult>({
          topology: deps.topology,
          endpointId: target.endpointId,
          kind: 'query',
          id: 'filesystem.readDirectory',
          payload: { uri: input.uri, maxEntries: input.maxEntries } satisfies ReadDirectoryInput,
        })
      },
    ),
    defaultErrorCode: 'common.unexpected',
  })
}
