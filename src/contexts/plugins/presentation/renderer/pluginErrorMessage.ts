import { translate } from '@app/renderer/i18n'
import { toErrorMessage } from '@app/renderer/shell/utils/format'
import { isAppErrorDescriptor, OpenCoveAppError } from '@shared/errors/appError'
import { isOutcomeUnknown } from '@shared/errors/unansweredRequestMessage'

/** The producer and transport boundary own privacy; plugin author diagnostics remain visible. */
export function pluginErrorMessage(error: unknown): string {
  const descriptor =
    error instanceof OpenCoveAppError
      ? error.toDescriptor()
      : isAppErrorDescriptor(error)
        ? error
        : undefined
  if (
    descriptor?.code === 'plugin.operation_failed' &&
    typeof descriptor.debugMessage === 'string' &&
    descriptor.debugMessage.trim()
  ) {
    return descriptor.debugMessage.slice(0, 2000)
  }
  const isKnownFailure = descriptor !== undefined && descriptor.code !== 'plugin.operation_failed'
  return isKnownFailure || isOutcomeUnknown(error)
    ? toErrorMessage(error)
    : translate('messages.pluginOperationFailed')
}
