import type { TranslateFn } from '@app/renderer/i18n'
import { toAppErrorDescriptor } from '@shared/errors/appError'
import { toErrorMessage } from '@app/renderer/shell/utils/format'

/** What an explorer read failure says, and the one action that can help: none, retry, or approve. */
export type ExplorerReadError = { message: string; kind: 'retry' | 'approve' | 'none' }

/**
 * Retry appears only where a retry can succeed, Approve folder only for an unapproved local folder.
 * `remoteMount` is null when it is not known whether the mount is a Worker's (the mounts could not
 * be listed): nothing is approved then, and a retry lists the mounts again. An out-of-mount read on
 * a binding that was just resolved means the resolver and the main-side fence disagree (#894); a
 * retry cannot fix that, and a folder outside a Worker's mount is fixed in the Mount Manager.
 */
export function describeExplorerReadError(
  error: unknown,
  options: { remoteMount: boolean | null; t: TranslateFn },
): ExplorerReadError {
  const descriptor = toAppErrorDescriptor(error)
  if (descriptor.code === 'common.invalid_input' && descriptor.params?.reason === 'outside_mount') {
    return {
      message: options.t(
        options.remoteMount === true
          ? 'spaceExplorer.outsideWorkerMount'
          : 'spaceExplorer.outsideMount',
      ),
      kind: 'none',
    }
  }
  if (descriptor.code === 'common.approved_path_required') {
    return {
      message: toErrorMessage(error),
      kind:
        options.remoteMount === false ? 'approve' : options.remoteMount === true ? 'none' : 'retry',
    }
  }
  return { message: toErrorMessage(error), kind: 'retry' }
}
