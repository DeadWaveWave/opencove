import React, { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import { act, render } from '@testing-library/react'
import type { Edge, Node, ReactFlowInstance, Viewport } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@app/renderer/shell/store/useAppStore'
import { CanvasStoreTestProvider } from '../../../../../../../../tests/support/canvasStoreTestHarness'
import type { TerminalNodeData, WorkspaceState } from '../../../types'
import type { CanvasFocusRequest } from '../types'
import { focusNodeInViewport } from '../helpers'
import { useWorkspaceCanvasViewportNavigation } from './useViewportNavigation'
import { requestViewportNodeInputFocus } from '../requestViewportNodeInputFocus'

vi.mock('../requestViewportNodeInputFocus', () => ({
  requestViewportNodeInputFocus: vi.fn(() => vi.fn()),
}))

const NODE: Node<TerminalNodeData> = {
  id: 'agent-1',
  type: 'terminalNode',
  position: { x: 2_400, y: 1_600 },
  data: {
    sessionId: 'session-1',
    title: 'Agent 1',
    width: 480,
    height: 320,
    kind: 'agent',
    status: 'standby',
    startedAt: null,
    endedAt: null,
    exitCode: null,
    lastError: null,
    scrollback: null,
    agent: null,
    task: null,
    note: null,
    image: null,
    document: null,
    website: null,
  },
}

// The committed camera of each workspace, as the app store holds it. The entry reads it through
// the document reader of the render (#647 S8), so the harness seeds the store and takes no
// viewport input.
const PERSISTED_VIEWPORT: Viewport = { x: -120, y: -80, zoom: 0.6 }
const VIEWPORT_2: Viewport = { x: 300, y: 40, zoom: 1.4 }
// Both workspaces start at the same camera, so the cases that switch keep their expectations; the
// entry rows give workspace 2 a camera of its own.
const COMMITTED: Record<string, Viewport> = {
  'workspace-1': PERSISTED_VIEWPORT,
  'workspace-2': PERSISTED_VIEWPORT,
}
const DISTINCT_COMMITTED: Record<string, Viewport> = {
  'workspace-1': PERSISTED_VIEWPORT,
  'workspace-2': VIEWPORT_2,
}

function seedCommittedViewports(viewports: Record<string, Viewport> = COMMITTED): void {
  const workspaces = Object.entries(viewports).map(
    ([id, viewport]): WorkspaceState => ({
      id,
      name: id,
      path: `/tmp/${id}`,
      worktreesRoot: '',
      nodes: [],
      spaces: [],
      activeSpaceId: null,
      spaceArchiveRecords: [],
      viewport,
      isMinimapVisible: false,
    }),
  )
  useAppStore.setState({ workspaces, activeWorkspaceId: workspaces[0]?.id ?? null })
}

function commitViewport(workspaceId: string, viewport: Viewport): void {
  useAppStore.setState({
    workspaces: useAppStore
      .getState()
      .workspaces.map(workspace =>
        workspace.id === workspaceId ? { ...workspace, viewport } : workspace,
      ),
  })
}

// The hook's effect lists `expandNode` and `focusSpaceInViewport`: a new function on every render
// would rerun it on every render and hide an input that is missing from that list, such as
// `focusTargetExists` (the "retries a delayed node" case relies on it alone to rerun it).
const NO_SPACE_FOCUS = (): boolean => false
const NO_ALL_SPACES_FOCUS = (): void => undefined

function ViewportNavigation({
  reactFlow,
  workspaceId,
  focusNodeId,
  focusNodeInput,
  focusSpaceId,
  focusAllSpaces,
  focusSequence,
  nodes,
  focusSpaceInViewport,
  focusAllInViewport,
}: {
  reactFlow: ReactFlowInstance<Node<TerminalNodeData>, Edge>
  workspaceId: string
  focusNodeId?: string | null
  focusNodeInput?: boolean
  focusSpaceId?: string | null
  focusAllSpaces?: boolean
  focusSequence?: number
  nodes: Node<TerminalNodeData>[]
  focusSpaceInViewport: (spaceId: string) => boolean
  focusAllInViewport: () => void
}): React.JSX.Element {
  const canvasRef = useRef<HTMLDivElement>(null)
  const nodesRef = useRef(nodes)
  nodesRef.current = nodes
  const expandNode = useCallback((id: string) => nodesRef.current.find(node => node.id === id), [])

  // The shell hands the canvas one request object that stays the same until a new request is made;
  // the cases below describe it with the fields they vary.
  const sequence = focusSequence ?? 0
  const focusRequest = useMemo<CanvasFocusRequest | null>(() => {
    if (focusAllSpaces) {
      return { kind: 'allSpaces', sequence }
    }
    if (focusNodeId) {
      return { kind: 'node', nodeId: focusNodeId, sequence, focusInput: focusNodeInput }
    }
    if (focusSpaceId) {
      return { kind: 'space', spaceId: focusSpaceId, sequence }
    }
    return null
  }, [focusAllSpaces, focusNodeId, focusNodeInput, focusSpaceId, sequence])

  useWorkspaceCanvasViewportNavigation({
    canvasRef,
    workspaceId,
    reactFlow,
    focusRequest,
    focusTargetExists: Boolean(focusNodeId) && nodes.some(node => node.id === focusNodeId),
    expandNode,
    focusSpaceInViewport,
    focusAllInViewport,
    focusNodeTargetZoom: 1,
  })

  return (
    <div ref={canvasRef}>
      {nodes.map(node => (
        <div key={node.id} className="react-flow__node" data-id={node.id} />
      ))}
    </div>
  )
}

// Under the canvas store provider of `workspaceId`, as the canvas renders it: a new id gives the
// hook a new document reader in the same render, which is what an entry is keyed on.
function ViewportNavigationHarness({
  workspaceId = 'workspace-1',
  focusSpaceId = null,
  focusSequence = 1,
  nodes = [NODE],
  focusSpaceInViewport = NO_SPACE_FOCUS,
  focusAllInViewport = NO_ALL_SPACES_FOCUS,
  ...rest
}: {
  reactFlow: ReactFlowInstance<Node<TerminalNodeData>, Edge>
  workspaceId?: string
  focusNodeId?: string | null
  focusNodeInput?: boolean
  focusSpaceId?: string | null
  focusAllSpaces?: boolean
  focusSequence?: number
  nodes?: Node<TerminalNodeData>[]
  focusSpaceInViewport?: (spaceId: string) => boolean
  focusAllInViewport?: () => void
}): React.JSX.Element {
  return (
    <CanvasStoreTestProvider workspaceId={workspaceId}>
      <ViewportNavigation
        {...rest}
        workspaceId={workspaceId}
        focusSpaceId={focusSpaceId}
        focusSequence={focusSequence}
        nodes={nodes}
        focusSpaceInViewport={focusSpaceInViewport}
        focusAllInViewport={focusAllInViewport}
      />
    </CanvasStoreTestProvider>
  )
}

describe('useWorkspaceCanvasViewportNavigation', () => {
  let nextFrameId = 1
  let frames: Map<number, FrameRequestCallback>

  beforeEach(() => {
    seedCommittedViewports()
    vi.mocked(requestViewportNodeInputFocus).mockClear()
    frames = new Map()
    nextFrameId = 1
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
      const frameId = nextFrameId++
      frames.set(frameId, callback)
      return frameId
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(frameId => {
      frames.delete(frameId)
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    useAppStore.setState(useAppStore.getInitialState(), true)
  })

  function flushAnimationFrames(): void {
    const pending = [...frames.entries()]
    frames.clear()
    pending.forEach(([, callback]) => callback(0))
  }

  function createReactFlow(): ReactFlowInstance<Node<TerminalNodeData>, Edge> {
    return {
      viewportInitialized: true,
      getViewport: vi.fn(() => PERSISTED_VIEWPORT),
      setViewport: vi.fn(async () => true),
      setCenter: vi.fn(async () => true),
      zoomTo: vi.fn(async () => true),
    } as unknown as ReactFlowInstance<Node<TerminalNodeData>, Edge>
  }

  it('replaces navigation brackets and expires each new pulse after exactly 2400ms', () => {
    vi.useFakeTimers()
    const reactFlow = createReactFlow()
    const nodes = [NODE, { ...NODE, id: 'other' }]
    const view = render(
      <ViewportNavigationHarness reactFlow={reactFlow} nodes={nodes} focusNodeId={NODE.id} />,
    )
    try {
      const first = view.container.querySelector('[data-id="agent-1"]')!
      const other = view.container.querySelector('[data-id="other"]')!
      expect(first.querySelector('.cove-window-focus-brackets')).not.toBeNull()
      act(() => vi.advanceTimersByTime(1200))
      view.rerender(
        <ViewportNavigationHarness reactFlow={reactFlow} nodes={nodes} focusNodeId="other" />,
      )
      expect(first.querySelector('.cove-window-focus-brackets')).toBeNull()
      act(() => vi.advanceTimersByTime(2399))
      expect(other.getAttribute('data-cove-navigation-focus')).toBe('true')
      act(() => vi.advanceTimersByTime(1))
      expect(other.querySelector('.cove-window-focus-brackets')).toBeNull()
      expect(other.hasAttribute('data-cove-navigation-focus')).toBe(false)
      view.rerender(
        <ViewportNavigationHarness
          reactFlow={reactFlow}
          nodes={nodes}
          focusNodeId={NODE.id}
          focusSequence={2}
        />,
      )
      expect(first.querySelector('.cove-window-focus-brackets')).not.toBeNull()
      view.unmount()
      expect(first.hasAttribute('data-cove-navigation-focus')).toBe(false)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it('finishes initial restoration before a newly created node takes the viewport', () => {
    const reactFlow = createReactFlow()
    render(<ViewportNavigationHarness reactFlow={reactFlow} />)

    focusNodeInViewport(reactFlow, NODE)
    act(flushAnimationFrames)

    const restoreOrder = vi.mocked(reactFlow.setViewport).mock.invocationCallOrder.at(-1)!
    const focusOrder = vi.mocked(reactFlow.setCenter).mock.invocationCallOrder.at(-1)!
    expect(restoreOrder).toBeLessThan(focusOrder)
  })

  it('does not let the persisted viewport overwrite an explicit agent focus request', () => {
    const reactFlow = createReactFlow()

    render(<ViewportNavigationHarness reactFlow={reactFlow} focusNodeId={NODE.id} focusNodeInput />)

    act(flushAnimationFrames)

    expect(reactFlow.setCenter).toHaveBeenCalledWith(2_640, 1_760, {
      duration: 220,
      interpolate: 'smooth',
      zoom: 1,
    })
    expect(reactFlow.setViewport).not.toHaveBeenCalled()
    expect(requestViewportNodeInputFocus).toHaveBeenCalledWith(NODE.id)
  })

  it.each([undefined, false])('only locates a node when input focus is %s', focusNodeInput => {
    const reactFlow = createReactFlow()
    render(
      <ViewportNavigationHarness
        reactFlow={reactFlow}
        focusNodeId={NODE.id}
        focusNodeInput={focusNodeInput}
      />,
    )

    act(flushAnimationFrames)

    expect(reactFlow.setCenter).toHaveBeenCalledWith(2_640, 1_760, {
      duration: 220,
      interpolate: 'smooth',
      zoom: 1,
    })
    expect(requestViewportNodeInputFocus).not.toHaveBeenCalled()
  })

  it('retries a delayed node with the original locate-only input intent', () => {
    const reactFlow = createReactFlow()
    const rendered = render(
      <ViewportNavigationHarness
        reactFlow={reactFlow}
        focusNodeId={NODE.id}
        focusNodeInput={false}
        nodes={[]}
      />,
    )
    act(flushAnimationFrames)
    expect(reactFlow.setViewport).toHaveBeenCalledWith(PERSISTED_VIEWPORT, { duration: 0 })

    rendered.rerender(
      <ViewportNavigationHarness
        reactFlow={reactFlow}
        focusNodeId={NODE.id}
        focusNodeInput={false}
        nodes={[NODE]}
      />,
    )

    expect(reactFlow.setCenter).toHaveBeenCalledTimes(1)
    expect(requestViewportNodeInputFocus).not.toHaveBeenCalled()
  })

  // A request whose target has not appeared yet is retried by the request effect, which never
  // restores: the camera of the entry stays where the entry put it.
  it('does not restore again while a delayed request is still waiting for its node', () => {
    const reactFlow = createReactFlow()
    const rendered = render(
      <ViewportNavigationHarness reactFlow={reactFlow} focusNodeId={NODE.id} nodes={[]} />,
    )
    expect(reactFlow.setViewport).toHaveBeenCalledTimes(1)
    expect(reactFlow.setViewport).toHaveBeenCalledWith(PERSISTED_VIEWPORT, { duration: 0 })

    rendered.rerender(
      <ViewportNavigationHarness reactFlow={reactFlow} focusNodeId={NODE.id} nodes={[]} />,
    )
    rendered.rerender(
      <ViewportNavigationHarness
        reactFlow={reactFlow}
        focusNodeId={NODE.id}
        nodes={[{ ...NODE, id: 'unrelated' }]}
      />,
    )

    expect(reactFlow.setViewport).toHaveBeenCalledTimes(1)
    expect(reactFlow.setCenter).not.toHaveBeenCalled()
  })

  it.each([undefined, false])(
    'cancels pending input focus when newer input intent is %s',
    focusNodeInput => {
      const cancelFocus = vi.fn()
      vi.mocked(requestViewportNodeInputFocus).mockReturnValueOnce(cancelFocus)
      const reactFlow = createReactFlow()
      const rendered = render(
        <ViewportNavigationHarness reactFlow={reactFlow} focusNodeId={NODE.id} focusNodeInput />,
      )
      act(flushAnimationFrames)

      rendered.rerender(
        <ViewportNavigationHarness
          reactFlow={reactFlow}
          focusNodeId={NODE.id}
          focusNodeInput={focusNodeInput}
          focusSequence={2}
        />,
      )

      expect(cancelFocus).toHaveBeenCalled()
      expect(requestViewportNodeInputFocus).toHaveBeenCalledTimes(1)
      expect(reactFlow.setCenter).toHaveBeenCalledTimes(2)
    },
  )

  it('cancels pending input focus when the current request no longer requests it', () => {
    const cancelFocus = vi.fn()
    vi.mocked(requestViewportNodeInputFocus).mockReturnValueOnce(cancelFocus)
    const reactFlow = createReactFlow()
    const rendered = render(
      <ViewportNavigationHarness reactFlow={reactFlow} focusNodeId={NODE.id} focusNodeInput />,
    )
    act(flushAnimationFrames)

    rendered.rerender(<ViewportNavigationHarness reactFlow={reactFlow} focusNodeId={NODE.id} />)

    expect(cancelFocus).toHaveBeenCalled()
    expect(requestViewportNodeInputFocus).toHaveBeenCalledTimes(1)
    expect(reactFlow.setCenter).toHaveBeenCalledTimes(1)
  })

  it('restores the persisted viewport when there is no explicit focus request', () => {
    const reactFlow = createReactFlow()

    render(<ViewportNavigationHarness reactFlow={reactFlow} focusNodeId={null} />)

    act(flushAnimationFrames)

    expect(reactFlow.setViewport).toHaveBeenCalledWith(PERSISTED_VIEWPORT, { duration: 0 })
    expect(reactFlow.setCenter).not.toHaveBeenCalled()
  })

  it('falls back to the persisted viewport when the requested agent no longer exists', () => {
    const reactFlow = createReactFlow()

    render(
      <ViewportNavigationHarness
        reactFlow={reactFlow}
        focusNodeId="deleted-agent"
        nodes={[NODE]}
      />,
    )

    act(flushAnimationFrames)

    expect(reactFlow.setViewport).toHaveBeenCalledWith(PERSISTED_VIEWPORT, { duration: 0 })
    expect(reactFlow.setCenter).not.toHaveBeenCalled()
  })

  it('does not let the persisted viewport overwrite an explicit space focus request', () => {
    const reactFlow = createReactFlow()
    const focusSpaceInViewport = vi.fn(() => true)

    render(
      <ViewportNavigationHarness
        reactFlow={reactFlow}
        focusNodeId={null}
        focusSpaceId="space-1"
        focusSpaceInViewport={focusSpaceInViewport}
      />,
    )

    act(flushAnimationFrames)

    expect(focusSpaceInViewport).toHaveBeenCalledWith('space-1')
    expect(reactFlow.setViewport).not.toHaveBeenCalled()
  })

  it('applies a newer focus sequence for the same agent', () => {
    const reactFlow = createReactFlow()
    const rendered = render(
      <ViewportNavigationHarness reactFlow={reactFlow} focusNodeId={NODE.id} focusSequence={1} />,
    )
    act(flushAnimationFrames)

    rendered.rerender(
      <ViewportNavigationHarness reactFlow={reactFlow} focusNodeId={NODE.id} focusSequence={2} />,
    )
    act(flushAnimationFrames)

    expect(reactFlow.setCenter).toHaveBeenCalledTimes(2)
  })

  it('accepts the same agent again after the request was cleared', () => {
    const cancelFocus = vi.fn()
    vi.mocked(requestViewportNodeInputFocus).mockReturnValueOnce(cancelFocus)
    const reactFlow = createReactFlow()
    const rendered = render(
      <ViewportNavigationHarness
        reactFlow={reactFlow}
        focusNodeId={NODE.id}
        focusNodeInput
        focusSequence={1}
      />,
    )
    act(flushAnimationFrames)

    rendered.rerender(<ViewportNavigationHarness reactFlow={reactFlow} focusNodeId={null} />)
    expect(cancelFocus).toHaveBeenCalled()
    rendered.rerender(
      <ViewportNavigationHarness
        reactFlow={reactFlow}
        focusNodeId={NODE.id}
        focusNodeInput
        focusSequence={1}
      />,
    )

    expect(reactFlow.setCenter).toHaveBeenCalledTimes(2)
    expect(requestViewportNodeInputFocus).toHaveBeenCalledTimes(2)
  })

  // Returning to the project canvas no longer clears the request: it is a request of its own kind
  // and the sequence keeps counting (#821 item 1). A node request after it is served again.
  it('accepts the same agent again after an all-Spaces request replaced its request', () => {
    const cancelFocus = vi.fn()
    vi.mocked(requestViewportNodeInputFocus).mockReturnValueOnce(cancelFocus)
    const reactFlow = createReactFlow()
    const focusAllInViewport = vi.fn()
    const rendered = render(
      <ViewportNavigationHarness
        reactFlow={reactFlow}
        focusNodeId={NODE.id}
        focusNodeInput
        focusSequence={1}
        focusAllInViewport={focusAllInViewport}
      />,
    )
    act(flushAnimationFrames)

    rendered.rerender(
      <ViewportNavigationHarness
        reactFlow={reactFlow}
        focusAllSpaces
        focusSequence={2}
        focusAllInViewport={focusAllInViewport}
      />,
    )
    expect(cancelFocus).toHaveBeenCalled()
    expect(focusAllInViewport).toHaveBeenCalledTimes(1)
    rendered.rerender(
      <ViewportNavigationHarness
        reactFlow={reactFlow}
        focusNodeId={NODE.id}
        focusNodeInput
        focusSequence={1}
        focusAllInViewport={focusAllInViewport}
      />,
    )

    expect(reactFlow.setCenter).toHaveBeenCalledTimes(2)
    expect(requestViewportNodeInputFocus).toHaveBeenCalledTimes(2)
  })

  describe('the all-Spaces request', () => {
    it('flies to all Spaces once for each sequence while the canvas is shown', () => {
      const reactFlow = createReactFlow()
      const focusAllInViewport = vi.fn()
      const rendered = render(
        <ViewportNavigationHarness reactFlow={reactFlow} focusAllInViewport={focusAllInViewport} />,
      )
      expect(focusAllInViewport).not.toHaveBeenCalled()

      const request = (sequence: number) => (
        <ViewportNavigationHarness
          reactFlow={reactFlow}
          focusAllSpaces
          focusSequence={sequence}
          focusAllInViewport={focusAllInViewport}
        />
      )
      rendered.rerender(request(2))
      expect(focusAllInViewport).toHaveBeenCalledTimes(1)

      rendered.rerender(request(2))
      expect(focusAllInViewport).toHaveBeenCalledTimes(1)

      rendered.rerender(request(3))
      expect(focusAllInViewport).toHaveBeenCalledTimes(2)
      // The camera of a shown canvas is only moved by the command, never restored.
      expect(reactFlow.setViewport).toHaveBeenCalledTimes(1)
    })

    it('restores the committed camera when it arrives with the entry, and does not fly later', () => {
      const reactFlow = createReactFlow()
      const focusAllInViewport = vi.fn()
      const request = (workspaceId: string) => (
        <ViewportNavigationHarness
          reactFlow={reactFlow}
          workspaceId={workspaceId}
          focusAllSpaces
          focusSequence={4}
          focusAllInViewport={focusAllInViewport}
        />
      )
      seedCommittedViewports(DISTINCT_COMMITTED)
      const rendered = render(request('workspace-1'))
      expect(reactFlow.setViewport).toHaveBeenLastCalledWith(PERSISTED_VIEWPORT, { duration: 0 })

      // The project canvas of another workspace is chosen: the switch carries the request.
      rendered.rerender(request('workspace-2'))
      act(flushAnimationFrames)
      expect(reactFlow.setViewport).toHaveBeenLastCalledWith(VIEWPORT_2, { duration: 0 })
      rendered.rerender(request('workspace-2'))

      expect(focusAllInViewport).not.toHaveBeenCalled()
    })

    it('does not fly again for a request it served before an unrelated render', () => {
      const reactFlow = createReactFlow()
      const focusAllInViewport = vi.fn()
      const rendered = render(
        <ViewportNavigationHarness reactFlow={reactFlow} focusAllInViewport={focusAllInViewport} />,
      )
      const request = (nodes: Node<TerminalNodeData>[]) => (
        <ViewportNavigationHarness
          reactFlow={reactFlow}
          focusAllSpaces
          focusSequence={2}
          nodes={nodes}
          focusAllInViewport={focusAllInViewport}
        />
      )
      rendered.rerender(request([NODE]))
      rendered.rerender(request([NODE, { ...NODE, id: 'other' }]))

      expect(focusAllInViewport).toHaveBeenCalledTimes(1)
    })
  })

  it('stops an active transition at its live position when the canvas unmounts', () => {
    const reactFlow = createReactFlow()
    const rendered = render(
      <ViewportNavigationHarness reactFlow={reactFlow} focusNodeId={NODE.id} />,
    )
    act(flushAnimationFrames)
    const interruptedViewport = { x: -500, y: -300, zoom: 0.8 }
    vi.mocked(reactFlow.getViewport).mockReturnValue(interruptedViewport)
    rendered.unmount()
    expect(reactFlow.setViewport).toHaveBeenLastCalledWith(interruptedViewport, { duration: 0 })
  })

  it('stops the previous workspace before restoring the next one', () => {
    seedCommittedViewports(DISTINCT_COMMITTED)
    const reactFlow = createReactFlow()
    const rendered = render(
      <ViewportNavigationHarness reactFlow={reactFlow} focusNodeId={NODE.id} />,
    )
    act(flushAnimationFrames)
    const liveViewport = { x: -900, y: -200, zoom: 0.9 }
    vi.mocked(reactFlow.getViewport).mockReturnValue(liveViewport)
    rendered.rerender(<ViewportNavigationHarness reactFlow={reactFlow} workspaceId="workspace-2" />)
    expect(reactFlow.setViewport).toHaveBeenNthCalledWith(1, liveViewport, { duration: 0 })
    act(flushAnimationFrames)
    expect(reactFlow.setViewport).toHaveBeenLastCalledWith(VIEWPORT_2, { duration: 0 })
  })

  it('cancels the old workspace input focus before requesting focus in the next workspace', () => {
    const cancelOldFocus = vi.fn()
    const cancelNewFocus = vi.fn()
    vi.mocked(requestViewportNodeInputFocus)
      .mockReturnValueOnce(cancelOldFocus)
      .mockReturnValueOnce(cancelNewFocus)
    const reactFlow = createReactFlow()
    const rendered = render(
      <ViewportNavigationHarness reactFlow={reactFlow} focusNodeId={NODE.id} focusNodeInput />,
    )

    rendered.rerender(
      <ViewportNavigationHarness
        reactFlow={reactFlow}
        workspaceId="workspace-2"
        focusNodeId={NODE.id}
        focusNodeInput
      />,
    )

    expect(cancelOldFocus).toHaveBeenCalled()
    expect(requestViewportNodeInputFocus).toHaveBeenCalledTimes(2)
    expect(cancelOldFocus.mock.invocationCallOrder.at(-1)).toBeLessThan(
      vi.mocked(requestViewportNodeInputFocus).mock.invocationCallOrder[1],
    )
    expect(cancelNewFocus).not.toHaveBeenCalled()
    rendered.unmount()
    expect(cancelNewFocus).toHaveBeenCalled()
  })

  it('does not start a pending navigation after unmount', () => {
    const reactFlow = { ...createReactFlow(), viewportInitialized: false }
    const rendered = render(
      <ViewportNavigationHarness reactFlow={reactFlow} focusNodeId={NODE.id} />,
    )
    rendered.unmount()
    act(flushAnimationFrames)
    expect(reactFlow.setCenter).not.toHaveBeenCalled()
  })

  it('keeps only the latest focus request while waiting for viewport initialization', () => {
    const reactFlow = { ...createReactFlow(), viewportInitialized: false }
    const rendered = render(
      <ViewportNavigationHarness reactFlow={reactFlow} focusNodeId={NODE.id} focusSequence={1} />,
    )

    rendered.rerender(
      <ViewportNavigationHarness
        reactFlow={{ ...reactFlow, viewportInitialized: true }}
        focusNodeId={NODE.id}
        focusSequence={2}
      />,
    )
    act(flushAnimationFrames)

    expect(reactFlow.setCenter).toHaveBeenCalledTimes(1)
    expect(vi.mocked(reactFlow.setViewport).mock.invocationCallOrder.at(-1)).toBeLessThan(
      vi.mocked(reactFlow.setCenter).mock.invocationCallOrder[0],
    )
  })

  // #647 S8: the entry is keyed on the workspace's document reader and reads the committed camera
  // when it runs. These rows are guards on the base; each names the mutation it kills.
  describe('the entry', () => {
    beforeEach(() => seedCommittedViewports(DISTINCT_COMMITTED))

    function lastRestore(reactFlow: ReactFlowInstance<Node<TerminalNodeData>, Edge>): unknown {
      return vi.mocked(reactFlow.setViewport).mock.calls.at(-1)?.[0]
    }

    it('A, then B, then A: each entry applies that workspace committed camera as it is then', () => {
      const reactFlow = createReactFlow()
      const rendered = render(<ViewportNavigationHarness reactFlow={reactFlow} />)
      expect(lastRestore(reactFlow)).toEqual(PERSISTED_VIEWPORT)

      rendered.rerender(
        <ViewportNavigationHarness reactFlow={reactFlow} workspaceId="workspace-2" />,
      )
      expect(lastRestore(reactFlow)).toEqual(VIEWPORT_2)

      // A's camera was committed while B was shown: the second entry into A reads the new value.
      const committedWhileAway = { x: -777, y: 55, zoom: 0.9 }
      commitViewport('workspace-1', committedWhileAway)
      rendered.rerender(<ViewportNavigationHarness reactFlow={reactFlow} />)
      expect(lastRestore(reactFlow)).toEqual(committedWhileAway)
      expect(vi.mocked(reactFlow.setViewport).mock.calls.at(-1)?.[1]).toEqual({ duration: 0 })
      expect(reactFlow.setCenter).not.toHaveBeenCalled()
    })

    it('a switch that carries a focus request flies to the target and does not restore', () => {
      const reactFlow = createReactFlow()
      const rendered = render(<ViewportNavigationHarness reactFlow={reactFlow} />)
      vi.mocked(reactFlow.setViewport).mockClear()
      const live = { x: -15, y: -25, zoom: 0.7 }
      vi.mocked(reactFlow.getViewport).mockReturnValue(live)

      rendered.rerender(
        <ViewportNavigationHarness
          reactFlow={reactFlow}
          workspaceId="workspace-2"
          focusNodeId={NODE.id}
          focusSequence={3}
        />,
      )

      expect(reactFlow.setCenter).toHaveBeenCalledTimes(1)
      // Only A's stop at its live position; B's camera is never applied.
      expect(vi.mocked(reactFlow.setViewport).mock.calls).toEqual([[live, { duration: 0 }]])
    })

    it('a commit of the shown workspace does not move the camera', () => {
      const reactFlow = createReactFlow()
      const rendered = render(<ViewportNavigationHarness reactFlow={reactFlow} />)
      act(flushAnimationFrames)
      vi.mocked(reactFlow.setViewport).mockClear()

      // What the commit point does after a settle: the document holds the camera on screen, and
      // the canvas renders again for whatever reason.
      act(() => commitViewport('workspace-1', { x: -500, y: -90, zoom: 1.2 }))
      rendered.rerender(<ViewportNavigationHarness reactFlow={reactFlow} />)
      rendered.rerender(<ViewportNavigationHarness reactFlow={reactFlow} />)
      act(flushAnimationFrames)

      expect(reactFlow.setViewport).not.toHaveBeenCalled()
      expect(reactFlow.setCenter).not.toHaveBeenCalled()
    })

    // The entry is keyed on the workspace's reader and on initialization, not on the instance:
    // a new instance object that is as initialized as the last one is not an entry.
    it('a new React Flow instance with the same initialization does not enter again', () => {
      const reactFlow = createReactFlow()
      const rendered = render(<ViewportNavigationHarness reactFlow={reactFlow} />)
      const next = createReactFlow()
      rendered.rerender(<ViewportNavigationHarness reactFlow={next} />)

      expect(next.setViewport).not.toHaveBeenCalledWith(PERSISTED_VIEWPORT, { duration: 0 })
      expect(next.setCenter).not.toHaveBeenCalled()
    })

    // A request that arrives after the entry is placed in the commit that carries it: a sibling
    // that renders after the hook sees the placement in its own layout effect, before any passive
    // effect runs.
    it('places a later focus request in the commit that carries it, before any passive effect', () => {
      const reactFlow = createReactFlow()
      const seenInLayout: number[] = []
      const Probe = (): null => {
        useLayoutEffect(() => {
          seenInLayout.push(vi.mocked(reactFlow.setCenter).mock.calls.length)
        })
        return null
      }
      const tree = (focusNodeId: string | null, focusSequence: number) => (
        <>
          <ViewportNavigationHarness
            reactFlow={reactFlow}
            focusNodeId={focusNodeId}
            focusSequence={focusSequence}
          />
          <Probe />
        </>
      )
      const rendered = render(tree(null, 1))
      expect(reactFlow.setCenter).not.toHaveBeenCalled()

      rendered.rerender(tree(NODE.id, 2))

      expect(reactFlow.setCenter).toHaveBeenCalledTimes(1)
      expect(seenInLayout.at(-1)).toBe(1)
    })

    it('an entry before viewportInitialized waits, then applies the workspace and the request it has by then', () => {
      const reactFlow = { ...createReactFlow(), viewportInitialized: false }
      // A live camera of its own, so a stop at the live position is told from a restore.
      const live = { x: 9, y: 9, zoom: 2 }
      vi.mocked(reactFlow.getViewport).mockReturnValue(live)
      const placed = () =>
        vi
          .mocked(reactFlow.setViewport)
          .mock.calls.map(([viewport]) => viewport)
          .filter(viewport => viewport !== live)
      const rendered = render(
        <ViewportNavigationHarness reactFlow={reactFlow} focusNodeId={NODE.id} focusSequence={1} />,
      )
      // Nothing is placed while React Flow is not initialized, also across a switch.
      rendered.rerender(
        <ViewportNavigationHarness
          reactFlow={reactFlow}
          workspaceId="workspace-2"
          focusNodeId="missing"
          focusSequence={2}
          nodes={[NODE]}
        />,
      )
      expect(reactFlow.setCenter).not.toHaveBeenCalled()
      expect(placed()).toEqual([])

      rendered.rerender(
        <ViewportNavigationHarness
          reactFlow={{ ...reactFlow, viewportInitialized: true }}
          workspaceId="workspace-2"
          focusNodeId="missing"
          focusSequence={2}
          nodes={[NODE]}
        />,
      )

      // Workspace 2's camera, once, and never workspace 1's.
      expect(placed()).toEqual([VIEWPORT_2])
      expect(reactFlow.setCenter).not.toHaveBeenCalled()
    })
  })
})
