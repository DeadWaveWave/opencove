import { useCallback } from 'react'
import { create } from 'zustand'
import type { MountDto } from '@shared/contracts/dto'
import { resolveRootCanvasDirectory, type RootCanvasDirectory } from '@contexts/space/application'
import { useCanvasWorkspaceId } from './canvasStoreContext'

type ProjectMounts = readonly Pick<MountDto, 'rootPath'>[]

interface ProjectMountsStore {
  /** A project that is not in it was not listed yet, which is not the same as having no mounts. */
  readonly mountsByProjectId: Readonly<Record<string, ProjectMounts>>
}

/**
 * What the Worker last answered to `mount.list`, for the canvas, which must decide a drop without
 * waiting. The Worker's topology owns the mounts: this is a projection of it, never persisted, and
 * as fresh as the shell's own lists, which are read again when a project is added or the topology
 * changes (`useWorkspaceMountRepair`).
 */
export const useProjectMountsStore = create<ProjectMountsStore>(() => ({ mountsByProjectId: {} }))

export function publishProjectMounts(projectId: string, mounts: ProjectMounts): void {
  useProjectMountsStore.setState(({ mountsByProjectId }) => ({
    mountsByProjectId: { ...mountsByProjectId, [projectId]: mounts },
  }))
}

function selectRootCanvasDirectory(
  { mountsByProjectId }: ProjectMountsStore,
  projectId: string,
  workspacePath: string,
): RootCanvasDirectory | null {
  return resolveRootCanvasDirectory({
    projectId,
    workspacePath,
    mounts: mountsByProjectId[projectId] ?? null,
  })
}

/**
 * A stable reader for a canvas handler: the directory of the root canvas as it is known when the
 * handler runs. It does not subscribe, and stays bound to the workspace of the render it was made in.
 */
export function useReadRootCanvasDirectory(
  workspacePath: string,
): () => RootCanvasDirectory | null {
  const workspaceId = useCanvasWorkspaceId()
  return useCallback(
    () => selectRootCanvasDirectory(useProjectMountsStore.getState(), workspaceId, workspacePath),
    [workspaceId, workspacePath],
  )
}

/** The same directory, subscribed, for a leaf that renders it. */
export function useRootCanvasDirectory(workspacePath: string): RootCanvasDirectory | null {
  const workspaceId = useCanvasWorkspaceId()
  return useProjectMountsStore(state =>
    selectRootCanvasDirectory(state, workspaceId, workspacePath),
  )
}
