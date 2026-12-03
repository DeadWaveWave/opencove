import type { TranslateFn } from '@app/renderer/i18n'
import { toAppErrorDescriptor } from '@shared/errors/appError'
import { toErrorMessage } from '../helpers'

/** What an explorer read failure says, and the one action that can help: none, retry, or approve. */
export type ExplorerReadError = { message: string; kind: 'retry' | 'approve' | 'none' }

/**
 * Retry appears only where a retry can succeed, Approve folder only for an unapproved local
 * folder. A folder outside a Worker's mount can be fixed in the Mount Manager, not here.
 */
export function describeExplorerReadError(
  error: unknown,
  options: { remoteMount: boolean; t: TranslateFn },
): ExplorerReadError {
  const descriptor = toAppErrorDescriptor(error)
  if (descriptor.code === 'common.invalid_input' && descriptor.params?.reason === 'outside_mount') {
    return options.remoteMount
      ? { message: options.t('spaceExplorer.outsideWorkerMount'), kind: 'none' }
      : { message: options.t('spaceExplorer.outsideMount'), kind: 'retry' }
  }
  if (descriptor.code === 'common.approved_path_required') {
    return { message: toErrorMessage(error), kind: options.remoteMount ? 'none' : 'approve' }
  }
  return { message: toErrorMessage(error), kind: 'retry' }
}
