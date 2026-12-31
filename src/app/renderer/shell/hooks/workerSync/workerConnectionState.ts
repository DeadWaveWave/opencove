import { toErrorMessage } from '../../utils/format'
import { useAppStore } from '../../store/useAppStore'
import { translate } from '@app/renderer/i18n'
import type { AppErrorDescriptor } from '@shared/contracts/dto'
import { toAppErrorDescriptor } from '@shared/errors/appError'
import { newerDocumentErrorPresentation } from '@shared/errors/newerDocumentError'
import {
  persistenceScope,
  setPublicationConnectionError,
} from '@contexts/workspace/presentation/renderer/utils/persistence/publicationState'
import { resetTerminalScrollbackCapability } from '@contexts/workspace/presentation/renderer'

/** The notice is part of an open canvas, where edits go on; the start screen has its own text. */
function noticeMessage(descriptor: AppErrorDescriptor): string {
  const newerDocument = newerDocumentErrorPresentation(descriptor)
  return newerDocument
    ? translate('messages.newerDocumentOnCanvas', { name: newerDocument.name })
    : toErrorMessage(descriptor)
}

/** Publication owns the block; application state exposes the typed reason to the UI. */
export function reportWorkerConnectionFailure(error: unknown): void {
  persistenceScope()
  // The Worker behind the next connection may be another version: ask it again before uploading.
  resetTerminalScrollbackCapability()
  const descriptor = toAppErrorDescriptor(error, 'persistence.unavailable')
  setPublicationConnectionError(descriptor)
  useAppStore.setState({
    workerConnectionError: descriptor,
    persistNotice: { tone: 'error', kind: 'connection', message: noticeMessage(descriptor) },
  })
}
export function clearWorkerConnectionFailure(): void {
  setPublicationConnectionError(null)
  if (useAppStore.getState().workerConnectionError) {
    // The connection recovered, maybe to another Worker version: ask it again before uploading.
    // Every successful pull also lands here; on a connection that never failed it keeps the answer.
    resetTerminalScrollbackCapability()
    useAppStore.setState(state => ({
      workerConnectionError: null,
      persistNotice: state.persistNotice?.kind === 'connection' ? null : state.persistNotice,
    }))
  }
}
export const WORKER_CONNECTION_RETRY_EVENT = 'opencove.retryWorkerConnection'
