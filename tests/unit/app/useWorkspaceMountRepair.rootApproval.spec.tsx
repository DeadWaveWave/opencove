import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import { useWorkspaceMountRepair } from '../../../src/app/renderer/shell/hooks/useWorkspaceMountRepair'
import { registerTerminalPreparationRecoveryPort } from '../../../src/contexts/workspace/presentation/renderer'
import type { WorkspaceState } from '../../../src/contexts/workspace/presentation/renderer/types'

// The topology event only re-runs the repair; its state update is not what is under test here.
vi.mock('../../../src/app/renderer/shell/utils/topologyEvents', () => ({
  notifyTopologyChanged: vi.fn(),
  subscribeTopologyChanged: () => () => undefined,
}))

// #427: mount.create approves the project root, so windows that could not start in it start now.
const originalApi = window.opencoveApi

beforeEach(() => {
  const spaces = [
    {
      id: 'a-space',
      name: 'a',
      directoryPath: '/tmp/a',
      targetMountId: 'mount-a',
      labelColor: null,
      nodeIds: [],
      rect: { x: 0, y: 0, width: 400, height: 300 },
    },
  ]
  useAppStore.setState({
    workspaces: [
      {
        id: 'a',
        name: 'a',
        path: '/tmp/a',
        worktreesRoot: '/tmp/a',
        nodes: [],
        spaces,
        activeSpaceId: null,
        spaceArchiveRecords: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        isMinimapVisible: true,
      } as unknown as WorkspaceState,
    ],
    activeWorkspaceId: 'a',
  })
})

afterEach(() => {
  Object.defineProperty(window, 'opencoveApi', {
    configurable: true,
    writable: true,
    value: originalApi,
  })
  useAppStore.setState(useAppStore.getInitialState(), true)
})

it('tells the terminal recovery once that a project root was approved by creating its mount', async () => {
  const created: string[] = []
  const invoke = vi.fn(async (request: { id: string; payload: { projectId?: string } }) => {
    if (request.id === 'mount.list') {
      return {
        projectId: 'a',
        mounts: created.length === 0 ? [] : [{ mountId: 'mount-a', projectId: 'a' }],
      }
    }
    if (request.id === 'mount.create') {
      created.push('a')
      return {
        mount: { mountId: 'mount-a', projectId: 'a', endpointId: 'local', rootPath: '/tmp/a' },
      }
    }
    return null
  })
  Object.defineProperty(window, 'opencoveApi', {
    configurable: true,
    writable: true,
    value: { meta: { platform: 'linux' }, controlSurface: { invoke } },
  })
  const recoverAfterRootApproval = vi.fn(async () => undefined)
  const unregister = registerTerminalPreparationRecoveryPort({
    retryNode: vi.fn(async () => undefined),
    approveFolder: vi.fn(async () => undefined),
    recoverAfterRootApproval,
  })

  const { unmount } = renderHook(() =>
    useWorkspaceMountRepair({ enabled: true, requestPersistFlush: vi.fn() }),
  )
  try {
    await waitFor(() => expect(recoverAfterRootApproval).toHaveBeenCalledTimes(1))
    expect(created).toEqual(['a'])
  } finally {
    // Unmount before the store is reset: a reset under a mounted hook is an update outside act.
    unmount()
    unregister()
  }
})
