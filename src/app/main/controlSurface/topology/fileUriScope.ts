import { createAppError } from '../../../../shared/errors/appError'
import { classifyPathWithinRoot } from '../../../../shared/utils/mountPathScope'

/**
 * The mount fence: only a path that is inside the root segment for segment passes. It never folds
 * a path segment's case (a case-sensitive directory may hold `Repo` beside `repo`); the shared rule
 * folds just the drive letter and the UNC host. A shape it cannot parse is outside.
 */
export function assertFileUriWithinRootUri(options: {
  rootUri: string
  uri: string
  debugMessage: string
}): void {
  if (classifyPathWithinRoot(options.rootUri, options.uri) === 'exact') {
    return
  }

  throw createAppError('common.invalid_input', {
    params: { reason: 'outside_mount' },
    debugMessage: options.debugMessage,
  })
}
