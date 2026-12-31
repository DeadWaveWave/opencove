import { toAppErrorDescriptor } from '../errors/appError'

/**
 * The Worker answers, but this version may not work with it or with its document: asking again
 * does not help until one of the two is updated, and publishing must stop.
 */
export function isWorkerConnectionRefusal(error: unknown): boolean {
  const { code } = toAppErrorDescriptor(error)
  return code === 'common.protocol_incompatible' || code === 'persistence.saved_by_newer_version'
}
