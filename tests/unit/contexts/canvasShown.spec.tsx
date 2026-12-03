import { act, render as renderTree, renderHook } from '@testing-library/react'
import type { Node, ReactFlowInstance } from '@xyflow/react'
import { StrictMode, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import { useCanvasCamera } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/canvasCamera'
import { useSpaceCreationLifetime } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useSpaces.creationLifetime'
import { useCanvasShown } from '../../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext'
import type { TerminalNodeData } from '../../../src/contexts/workspace/presentation/renderer/types'
import { CanvasStoreTestProvider } from '../../support/canvasStoreTestHarness'
import { createCanvasDocumentHarness } from '../../support/canvasDocumentHarness'

// #821 item 5: `useCanvasShown()` is true exactly while the canvas session that made it is shown.
// A session is one provider entry; the entry is replaced on a workspace switch (so A to B to A makes
// a new A) and ended when the canvas unmounts. The camera facade is a no-op whenever the function is
// false.

const A = 'shown-a'
const B = 'shown-b'

function seedTwoWorkspaces(): void {
  createCanvasDocumentHarness({ workspaceId: A })
  useAppStore.setState(state => ({
    workspaces: [...state.workspaces, { ...state.workspaces[0], id: B, nodes: [], spaces: [] }],
  }))
}

function renderShown(initial: string) {
  let shownWorkspace = initial
  const wrapper = ({ children }: { children: ReactNode }) => (
    <CanvasStoreTestProvider workspaceId={shownWorkspace}>{children}</CanvasStoreTestProvider>
  )
  const view = renderHook(() => useCanvasShown(), { wrapper })
  const show = (workspaceId: string) =>
    act(() => {
      shownWorkspace = workspaceId
      useAppStore.setState({ activeWorkspaceId: workspaceId })
      view.rerender()
    })
  return { view, show }
}

describe('useCanvasShown', () => {
  beforeEach(seedTwoWorkspaces)
  afterEach(() => useAppStore.setState(useAppStore.getInitialState(), true))

  it('is true while its workspace is the shown one', () => {
    const { view } = renderShown(A)

    expect(view.result.current()).toBe(true)
  })

  it('is false once the canvas shows another workspace, and for every workspace after a round trip', () => {
    const { view, show } = renderShown(A)
    const firstA = view.result.current

    show(B)
    const b = view.result.current
    expect(firstA()).toBe(false)
    expect(b()).toBe(true)

    show(A)
    const secondA = view.result.current
    // The A that is shown again is a new canvas session: the first one stays false.
    expect(firstA()).toBe(false)
    expect(b()).toBe(false)
    expect(secondA()).toBe(true)
  })

  // The replay of a strict-mode mount runs the provider's cleanup and then its effect on the same
  // entry: the entry must be shown again after it, or every guarded camera move would be dead.
  it('is true after a strict-mode mount and false after its unmount', () => {
    let shown: (() => boolean) | null = null
    function Probe(): null {
      shown = useCanvasShown()
      return null
    }
    const view = renderTree(
      <StrictMode>
        <CanvasStoreTestProvider workspaceId={A}>
          <Probe />
        </CanvasStoreTestProvider>
      </StrictMode>,
    )

    expect(shown!()).toBe(true)
    view.unmount()
    expect(shown!()).toBe(false)
  })

  it('stays true across renders of the same session and is false after unmount', () => {
    const { view } = renderShown(A)
    const shown = view.result.current

    view.rerender()
    expect(view.result.current).toBe(shown)

    view.unmount()
    expect(shown()).toBe(false)
  })
})

describe('useCanvasCamera', () => {
  beforeEach(seedTwoWorkspaces)
  afterEach(() => useAppStore.setState(useAppStore.getInitialState(), true))

  function render(initial: string) {
    const reactFlow = {
      setViewport: vi.fn(async () => true),
      setCenter: vi.fn(async () => true),
      fitView: vi.fn(async () => true),
      fitBounds: vi.fn(async () => true),
      zoomTo: vi.fn(async () => true),
    } as unknown as ReactFlowInstance<Node<TerminalNodeData>>
    let shownWorkspace = initial
    const view = renderHook(() => useCanvasCamera(reactFlow), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <CanvasStoreTestProvider workspaceId={shownWorkspace}>{children}</CanvasStoreTestProvider>
      ),
    })
    return {
      reactFlow,
      view,
      show: (workspaceId: string) =>
        act(() => {
          shownWorkspace = workspaceId
          useAppStore.setState({ activeWorkspaceId: workspaceId })
          view.rerender()
        }),
    }
  }

  it('forwards every move while its canvas is shown', async () => {
    const { reactFlow, view } = render(A)
    const camera = view.result.current

    await camera.setViewport({ x: 1, y: 2, zoom: 1 }, { duration: 0 })
    await camera.setCenter(1, 2)
    await camera.fitView()
    await camera.fitBounds({ x: 0, y: 0, width: 1, height: 1 })
    await camera.zoomTo(2)

    for (const name of ['setViewport', 'setCenter', 'fitView', 'fitBounds', 'zoomTo'] as const) {
      expect(reactFlow[name], name).toHaveBeenCalledTimes(1)
    }
  })

  it('does nothing from a camera of a session that is no longer shown, and says so', async () => {
    const { reactFlow, view, show } = render(A)
    const camera = view.result.current

    show(B)
    show(A)

    expect(await camera.setViewport({ x: 1, y: 2, zoom: 1 })).toBe(false)
    expect(await camera.setCenter(1, 2)).toBe(false)
    expect(await camera.fitView()).toBe(false)
    expect(await camera.fitBounds({ x: 0, y: 0, width: 1, height: 1 })).toBe(false)
    expect(await camera.zoomTo(2)).toBe(false)
    expect(reactFlow.setViewport).not.toHaveBeenCalled()
    expect(reactFlow.setCenter).not.toHaveBeenCalled()
    expect(reactFlow.fitView).not.toHaveBeenCalled()
    expect(reactFlow.fitBounds).not.toHaveBeenCalled()
    expect(reactFlow.zoomTo).not.toHaveBeenCalled()
  })

  it('moves the camera to a window through the same check', () => {
    const { reactFlow, view, show } = render(A)
    const camera = view.result.current
    const node = {
      position: { x: 0, y: 0 },
      data: { width: 100, height: 100 },
    } as Node<TerminalNodeData>

    camera.focusNode(node, { duration: 0 })
    expect(
      vi.mocked(reactFlow.setCenter).mock.calls.length +
        vi.mocked(reactFlow.setViewport).mock.calls.length,
    ).toBe(1)

    show(B)
    camera.focusNode(node, { duration: 0 })
    expect(
      vi.mocked(reactFlow.setCenter).mock.calls.length +
        vi.mocked(reactFlow.setViewport).mock.calls.length,
    ).toBe(1)
  })
})

describe('useSpaceCreationLifetime', () => {
  beforeEach(seedTwoWorkspaces)
  afterEach(() => useAppStore.setState(useAppStore.getInitialState(), true))

  function render(workspaceId: string, workspacePath: string) {
    let shownWorkspace = A
    const view = renderHook(
      (props: { workspaceId: string; workspacePath: string }) =>
        useSpaceCreationLifetime(props.workspaceId, props.workspacePath),
      {
        initialProps: { workspaceId, workspacePath },
        wrapper: ({ children }: { children: ReactNode }) => (
          <CanvasStoreTestProvider workspaceId={shownWorkspace}>{children}</CanvasStoreTestProvider>
        ),
      },
    )
    return {
      view,
      showB: () =>
        act(() => {
          shownWorkspace = B
          view.rerender({ workspaceId, workspacePath })
        }),
    }
  }

  it('is true for the workspace and path it was made for', () => {
    const { view } = render(A, '/a')

    expect(view.result.current()).toBe(true)
  })

  it('is false once the path changes, and the function of the new path is true', () => {
    const { view } = render(A, '/a')
    const first = view.result.current

    view.rerender({ workspaceId: A, workspacePath: '/moved' })

    expect(first()).toBe(false)
    expect(view.result.current()).toBe(true)
  })

  it('is false once the workspace changes', () => {
    const { view } = render(A, '/a')
    const first = view.result.current

    view.rerender({ workspaceId: B, workspacePath: '/a' })

    expect(first()).toBe(false)
  })

  it('is false once the canvas shows another workspace', () => {
    const { view, showB } = render(A, '/a')
    const first = view.result.current

    showB()

    expect(first()).toBe(false)
  })
})
