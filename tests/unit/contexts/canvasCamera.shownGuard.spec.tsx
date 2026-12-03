import { act } from '@testing-library/react'
import type { Edge, Node, ReactFlowInstance } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import { useWorkspaceCanvasArrange } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useArrange'
import { useWorkspaceCanvasSpaces } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useSpaces'
import type {
  TerminalNodeData,
  WorkspaceSpaceState,
} from '../../../src/contexts/workspace/presentation/renderer/types'
import {
  renderInTwoWorkspaces,
  stubOpencoveApi,
  WORKSPACE_A as A,
  WORKSPACE_B as B,
  type RuntimeCanvasContext,
} from '../../support/agentRuntimeHarness'
import { createRowNodes, createSpace } from '../../support/canvasSelectionFixtures'
import { createAgentSettingsReader } from '../../support/agentSettingsReader'

// #821 item 5: a camera move or a navigation that a callback of canvas session S starts does
// nothing unless S is shown when it runs. The camera is one React Flow instance shared by every
// workspace, and the canvas store is recreated on a switch, so a callback of A that runs while B is
// shown would move B's camera. The three sites that had no guard are driven here: the frame after
// an arrange (U1), the frame after `createEmptySpaceAtPoint` (U2), and the reply of
// `plugin.window.open` (U3, which navigates the shell instead of the camera).
//
// Each row runs in two workspaces that hold the same ids, shows B before the callback runs, and
// repeats the case through a round trip A to B to A: the A that is shown after it is a new canvas
// session, so a callback of the first one must stay silent there too.

vi.mock('@app/renderer/i18n', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('@contexts/plugins/presentation/renderer/usePluginRegistry', () => ({
  getPluginManifest: (pluginId: string) => ({
    id: pluginId,
    enabled: true,
    nodeKinds: ['plugin'],
    view: { minWidth: 100, minHeight: 100 },
  }),
}))

// The size and the zoom limits are read when a command runs.
vi.mock('@xyflow/react', async importOriginal => ({
  ...(await importOriginal<typeof import('@xyflow/react')>()),
  useStoreApi: () => ({
    getState: () => ({ width: 1440, height: 900, minZoom: 0.1, maxZoom: 2 }),
  }),
}))

const readAgentSettings = createAgentSettingsReader({
  focusNodeTargetZoom: 1,
  standardWindowSizeBucket: 'regular',
})

const reactFlow = {
  setViewport: vi.fn(),
  setCenter: vi.fn(),
  fitView: vi.fn(),
  fitBounds: vi.fn(),
  zoomTo: vi.fn(),
  getZoom: () => 1,
  getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
  getNodes: () => [] as Node<TerminalNodeData>[],
} as unknown as ReactFlowInstance<Node<TerminalNodeData>, Edge>

const cameraCalls = () =>
  [
    reactFlow.setViewport,
    reactFlow.setCenter,
    reactFlow.fitView,
    reactFlow.fitBounds,
    reactFlow.zoomTo,
  ].reduce((count, fn) => count + vi.mocked(fn).mock.calls.length, 0)

const invoke = vi.fn()

function spaceWithRect(id: string, nodeIds: string[]): WorkspaceSpaceState {
  return {
    ...createSpace(id, { x: 0, y: 0, width: 1000, height: 800 }, nodeIds),
    directoryPath: '/tmp/repo',
  }
}

function scattered(ids: string[]): Node<TerminalNodeData>[] {
  return createRowNodes(ids).map((node, index) => ({
    ...node,
    position: { x: index * 37, y: index * 11 },
    initialWidth: node.data.width,
    initialHeight: node.data.height,
  }))
}

const content = () => ({
  nodes: scattered(['n-1', 'n-2']),
  spaces: [spaceWithRect('space-1', ['n-1', 'n-2'])],
})

function useGuarded({ workspaceId, nodeStore }: RuntimeCanvasContext) {
  return {
    arrange: useWorkspaceCanvasArrange({ reactFlow, readAgentSettings }),
    spacesApi: useWorkspaceCanvasSpaces({
      workspaceId,
      workspacePath: `/tmp/${workspaceId}`,
      focusNodeTargetZoom: 1,
      standardWindowSizeBucket: 'regular',
      reactFlow,
    } as Parameters<typeof useWorkspaceCanvasSpaces>[0]),
    nodeStore,
  }
}

describe('late camera moves and navigation from a canvas session that is no longer shown', () => {
  let frames: Map<number, FrameRequestCallback>
  let nextFrame: number

  const flushFrames = () => {
    const pending = [...frames.values()]
    frames.clear()
    act(() => pending.forEach(callback => callback(0)))
  }

  beforeEach(() => {
    vi.clearAllMocks()
    frames = new Map()
    nextFrame = 1
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
      const id = nextFrame++
      frames.set(id, callback)
      return id
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => {
      frames.delete(id)
    })
    invoke.mockImplementation(async (request: { id: string }) =>
      request.id === 'mount.list'
        ? {
            mounts: [
              {
                mountId: 'mount-1',
                projectId: A,
                endpointId: 'local',
                targetId: 'target-1',
                rootPath: '/tmp/repo',
                rootUri: 'file:///tmp/repo',
                name: 'Local',
                sortOrder: 0,
                createdAt: '',
                updatedAt: '',
              },
            ],
          }
        : new Promise(() => undefined),
    )
    stubOpencoveApi({ controlSurface: { invoke } })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    useAppStore.setState({ focusRequest: null })
  })

  describe('the frame after an arrange in a Space (U1)', () => {
    it('moves the camera when its own canvas is still shown', () => {
      const two = renderInTwoWorkspaces(useGuarded, { a: content(), b: {} })
      act(() => two.view.result.current.arrange.arrangeInSpace('space-1'))
      expect(cameraCalls()).toBe(0)

      flushFrames()

      expect(reactFlow.setViewport).toHaveBeenCalledTimes(1)
    })

    it("does not move B's camera when B is shown before the frame", () => {
      const two = renderInTwoWorkspaces(useGuarded, { a: content(), b: {} })
      act(() => two.view.result.current.arrange.arrangeInSpace('space-1'))

      two.showB()
      flushFrames()

      expect(cameraCalls()).toBe(0)
    })

    it('does not move the camera of the A that is shown again after a round trip', () => {
      const two = renderInTwoWorkspaces(useGuarded, { a: content(), b: {} })
      act(() => two.view.result.current.arrange.arrangeCanvas())

      two.showB()
      two.showA()
      flushFrames()

      expect(cameraCalls()).toBe(0)
    })
  })

  describe('the frame after createEmptySpaceAtPoint (U2)', () => {
    const create = async (
      two: ReturnType<typeof renderInTwoWorkspaces<ReturnType<typeof useGuarded>>>,
    ) => {
      await act(async () => {
        await two.view.result.current.spacesApi.createEmptySpaceAtPoint({ x: 3000, y: 200 })
      })
    }

    it('flies to the new Space when its own canvas is still shown', async () => {
      const two = renderInTwoWorkspaces(useGuarded, { a: content(), b: {} })
      await create(two)

      flushFrames()

      expect(reactFlow.setViewport).toHaveBeenCalledTimes(1)
    })

    it("does not move B's camera when B is shown before the frame", async () => {
      const two = renderInTwoWorkspaces(useGuarded, { a: content(), b: {} })
      await create(two)

      two.showB()
      flushFrames()

      expect(cameraCalls()).toBe(0)
    })

    it('does not move the camera of the A that is shown again after a round trip', async () => {
      const two = renderInTwoWorkspaces(useGuarded, { a: content(), b: {} })
      await create(two)

      two.showB()
      two.showA()
      flushFrames()

      expect(cameraCalls()).toBe(0)
    })
  })

  describe('the reply of plugin.window.open (U3)', () => {
    const reply = { nodeId: 'plugin-node', projectId: A, created: true }
    let resolveReply: (value: typeof reply) => void

    beforeEach(() => {
      invoke.mockImplementation(
        () =>
          new Promise(resolve => {
            resolveReply = resolve as typeof resolveReply
          }),
      )
    })

    const open = (two: ReturnType<typeof renderInTwoWorkspaces<ReturnType<typeof useGuarded>>>) => {
      act(() => {
        two.view.result.current.nodeStore.createPluginNode({ x: 10, y: 10 }, 'plugin-1')
      })
    }

    const answer = async () => {
      await act(async () => {
        resolveReply(reply)
        await new Promise(resolve => setTimeout(resolve, 0))
      })
    }

    it('navigates to the window when the canvas that asked is still shown', async () => {
      const two = renderInTwoWorkspaces(useGuarded, { a: content(), b: {} })
      open(two)

      await answer()

      expect(useAppStore.getState().activeWorkspaceId).toBe(A)
      expect(useAppStore.getState().focusRequest).toMatchObject({
        kind: 'node',
        workspaceId: A,
        nodeId: 'plugin-node',
      })
    })

    it('leaves the user in B when the reply arrives after the switch', async () => {
      const two = renderInTwoWorkspaces(useGuarded, { a: content(), b: {} })
      open(two)

      two.showB()
      await answer()

      expect(useAppStore.getState().activeWorkspaceId).toBe(B)
      expect(useAppStore.getState().focusRequest).toBeNull()
    })

    it('does not navigate after a round trip either', async () => {
      const two = renderInTwoWorkspaces(useGuarded, { a: content(), b: {} })
      open(two)

      two.showB()
      two.showA()
      await answer()

      expect(useAppStore.getState().activeWorkspaceId).toBe(A)
      expect(useAppStore.getState().focusRequest).toBeNull()
    })
  })
})
