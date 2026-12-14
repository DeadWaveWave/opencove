import { vi } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerSpaceLifecycleHandlers } from '../../../src/app/main/controlSurface/handlers/spaceLifecycleHandlers'
import type { ControlSurfaceContext } from '../../../src/app/main/controlSurface/types'
import type { SpaceArchiveGitPort } from '../../../src/contexts/workspace/application/nodeControl/spaceArchive'
import type { ApprovedWorkspaceStore } from '../../../src/contexts/workspace/infrastructure/approval/ApprovedWorkspaceStore'
import { createInMemoryPersistenceStore } from './controlSurfaceHttpServer.sessionStreaming.testUtils'

export const projectId = 'project'

export function seedState(options: {
  nodes?: unknown[]
  spaces: unknown[]
  collapsedNodeIds?: string[]
}) {
  return {
    formatVersion: 1,
    activeWorkspaceId: projectId,
    settings: {},
    workspaces: [
      {
        id: projectId,
        name: 'Project',
        path: '/repo',
        worktreesRoot: '/trees',
        activeSpaceId: null,
        spaceArchiveRecords: [],
        nodes: options.nodes ?? [],
        spaces: options.spaces,
        ...(options.collapsedNodeIds ? { collapsedNodeIds: options.collapsedNodeIds } : {}),
      },
    ],
  }
}

export function fakeGit(overrides: Partial<SpaceArchiveGitPort> = {}): SpaceArchiveGitPort {
  return {
    isPathApproved: vi.fn(async () => true),
    listWorktrees: vi.fn(async () => [{ path: '/repo', head: 'a1', branch: 'main' }]),
    countUncommittedFiles: vi.fn(async () => 0),
    isBranchMerged: vi.fn(async () => true),
    removeWorktree: vi.fn(async () => ({
      deletedBranchName: null,
      branchDeleteError: null,
      directoryCleanupError: null,
    })),
    ...overrides,
  }
}

export async function lifecycleSurface(
  state: unknown,
  options: {
    git?: SpaceArchiveGitPort
    killExactSession?: (sessionId: string) => Promise<void>
  } = {},
) {
  const store = createInMemoryPersistenceStore()
  await store.writeAppState(state)
  const killExactSession = vi.fn(options.killExactSession ?? (async () => undefined))
  const closeWebsiteNode = vi.fn(async () => undefined)
  const surface = createControlSurface()
  registerSpaceLifecycleHandlers(surface, {
    getPersistenceStore: async () => store,
    approvedWorkspaces: {} as ApprovedWorkspaceStore,
    killExactSession,
    closeWebsiteNode,
    gitPort: options.git ?? fakeGit(),
  })
  const invoke = (id: string, payload: unknown, callerNodeId: string | null = null) =>
    surface.invoke(
      {
        now: () => new Date('2026-12-01T10:00:00.000Z'),
        ...(callerNodeId
          ? { requestAuth: { kind: 'session-grant', grant: { nodeId: callerNodeId } } }
          : {}),
      } as unknown as ControlSurfaceContext,
      { kind: 'command', id, payload },
    )
  return { store, surface, invoke, killExactSession, closeWebsiteNode }
}
