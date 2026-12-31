import { toFileUri } from '@contexts/filesystem/domain'
import type { MountTarget } from '../domain/mountTarget'
import { resolveSpaceDirectory, type RootCanvasDirectory } from './rootCanvasDirectory'

export interface SpaceLike {
  id: string
  directoryPath: string
  nodeIds: string[]
}

export interface SpaceExecutionTarget {
  workingDirectory: string
  mountTarget: MountTarget
}

/** `null` while the node is on a root canvas whose directory is not known. */
export function resolveSpaceExecutionTarget({
  spaces,
  nodeId,
  rootDirectory,
}: {
  spaces: SpaceLike[]
  nodeId: string
  rootDirectory: RootCanvasDirectory | null
}): SpaceExecutionTarget | null {
  const owningSpace = spaces.find(space => space.nodeIds.includes(nodeId)) ?? null
  const workingDirectory = resolveSpaceDirectory(owningSpace, rootDirectory)
  if (workingDirectory === null) {
    return null
  }

  return {
    workingDirectory,
    mountTarget: {
      scheme: 'file',
      rootPath: workingDirectory,
      rootUri: toFileUri(workingDirectory),
    },
  }
}
