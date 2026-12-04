import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import { useWorkspaceMountRepair } from '../../../src/app/renderer/shell/hooks/useWorkspaceMountRepair'
import type { WorkspaceState } from '../../../src/contexts/workspace/presentation/renderer/types'

const recoverNodesAwaitingApproval = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('../../../src/app/renderer/shell/hooks/terminalPreparationRecovery', () => ({
  recoverNodesAwaitingApproval,
}))

// The topology event only re-runs the repair; its state update is not what is under test here.
vi.mock('../../../src/app/renderer/shell/utils/topologyEvents', () => ({
  notifyTopologyChanged: vi.fn(),
  subscribeTopologyChanged: () => () => undefined,
}))

// #889: mount repair runs without a click, so it re-creates the mount without approving the root.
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

it('creates the mount without approving the root and does not announce an approval', async () => {
  const created: string[] = []
  const createPayloads: unknown[] = []
  const invoke = vi.fn(async (request: { id: string; payload: { projectId?: string } }) => {
    if (request.id === 'mount.create') {
      createPayloads.push(request.payload)
    }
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

  const { unmount } = renderHook(() =>
    useWorkspaceMountRepair({ enabled: true, requestPersistFlush: vi.fn() }),
  )
  try {
    await waitFor(() => expect(created).toEqual(['a']))
    expect(createPayloads).toEqual([
      expect.objectContaining({ approve: false, rootPath: '/tmp/a' }),
    ])
    expect(recoverNodesAwaitingApproval).not.toHaveBeenCalled()
  } finally {
    // Unmount before the store is reset: a reset under a mounted hook is an update outside act.
    unmount()
  }
})
