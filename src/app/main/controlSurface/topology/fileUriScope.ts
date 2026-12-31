import { fromFileUri, toFileUri } from '../../../../contexts/filesystem/domain'
import { createAppError, type OpenCoveAppError } from '../../../../shared/errors/appError'
import {
  classifyPathWithinRoot,
  rebaseAliasOntoRoot,
  type MountRootSpelling,
} from '../../../../shared/utils/mountPathScope'
import type { MountRootRef } from './mountCanonicalRoot'
import type { WorkerTopologyStore } from './topologyStoreTypes'

declare const fencedByMount: unique symbol

/**
 * A URI the mount fence answered, in the mount's own spelling. Only the fence makes one, and what
 * forwards or executes a mounted request takes nothing else: a handler cannot check one string and
 * use another (#995).
 */
export type MountUri = string & { readonly [fencedByMount]: true }

/** An operation's input whose URIs came from the fence. */
export type Fenced<Input> = {
  [Key in keyof Input]: Key extends 'uri' | `${string}Uri` ? MountUri : Input[Key]
}

/**
 * The mount fence: only a URI that is inside the root segment for segment passes. It never folds
 * a path segment's case (a case-sensitive directory may hold `Repo` beside `repo`); the shared rule
 * folds just the drive letter, the UNC host and the macOS alias `/private/{var,tmp,etc}`, and such a
 * URI passes as it was written. A shape it cannot parse is outside (`null`).
 */
export function fenceUriWithinRoot(rootUri: string, uri: string): MountUri | null {
  return classifyPathWithinRoot(rootUri, uri) === 'exact' ? (uri as MountUri) : null
}

/**
 * The fence for a root that is a symlink: a URI that names the root by its real path is written onto
 * the root's own spelling, and what is written has to pass the unchanged fence. The alias never
 * forwards the real path itself, because the Worker's approval check is weaker for it: a path under
 * an approved real root is approved as text, before a symlink inside the root is resolved.
 */
export function fenceMountUri(
  mount: MountRootSpelling & { rootUri: string },
  uri: string,
): MountUri | null {
  const fenced = fenceUriWithinRoot(mount.rootUri, uri)
  if (fenced !== null) {
    return fenced
  }
  const rebased = rebaseAliasOntoRoot(mount, uri)
  return rebased === null ? null : fenceUriWithinRoot(mount.rootUri, toFileUri(rebased))
}

/**
 * The fence for a request. A URI in the mount's spelling passes at once and costs nothing; any other
 * is decided with the root's real path, which the store checks at most once a minute.
 */
export async function resolveMountUri(options: {
  topology: Pick<WorkerTopologyStore, 'checkMountCanonicalRoot'>
  target: MountRootRef & { rootUri: string }
  uri: string
}): Promise<MountUri | null> {
  const { topology, target, uri } = options
  const fenced = fenceUriWithinRoot(target.rootUri, uri)
  if (fenced !== null) {
    return fenced
  }
  const canonicalRootPath = await topology.checkMountCanonicalRoot(target)
  return fenceMountUri(
    { rootPath: target.rootPath, rootUri: target.rootUri, canonicalRootPath },
    uri,
  )
}

export function outsideMountError(debugMessage: string): OpenCoveAppError {
  return createAppError('common.invalid_input', {
    params: { reason: 'outside_mount' },
    debugMessage,
  })
}

/** The filesystem path of a fenced URI. */
export function mountUriPath(uri: MountUri, label: string): string {
  const path = fromFileUri(uri)
  if (!path) {
    throw createAppError('common.invalid_input', { debugMessage: `Invalid payload for ${label}.` })
  }
  return path
}
