import { resolveLocalWorkerEndpointRef } from '@contexts/project/application/resolveLocalWorkerEndpointRef'
import {
  resolveSpaceExecutionTarget,
  type SpaceLike,
} from '@contexts/space/application/resolveSpaceExecutionTarget'
import type { RootCanvasDirectory } from '@contexts/space/application'
import type { TaskExecutionContext } from '../domain/taskExecutionContext'

export function resolveTaskExecutionContext({
  spaces,
  taskNodeId,
  rootDirectory,
}: {
  spaces: SpaceLike[]
  taskNodeId: string
  rootDirectory: RootCanvasDirectory | null
}): TaskExecutionContext | null {
  const target = resolveSpaceExecutionTarget({ spaces, nodeId: taskNodeId, rootDirectory })
  if (!target) {
    return null
  }
  const { workingDirectory, mountTarget } = target

  return {
    endpoint: resolveLocalWorkerEndpointRef(),
    target: mountTarget,
    scope: {
      rootPath: mountTarget.rootPath,
      rootUri: mountTarget.rootUri,
    },
    workingDirectory,
  }
}
