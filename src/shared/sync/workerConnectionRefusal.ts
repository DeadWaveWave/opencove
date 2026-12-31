import { toAppErrorDescriptor } from '../errors/appError'

/** The Worker answers, but this version may not work with it: asking again does not help. */
export function isWorkerConnectionRefusal(error: unknown): boolean {
  return toAppErrorDescriptor(error).code === 'common.protocol_incompatible'
}
