import { renderHook } from '@testing-library/react'
import type { Node, ReactFlowInstance } from '@xyflow/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TerminalNodeData } from '../../../types'
import { CanvasStoreTestProvider } from '../../../../../../../../tests/support/canvasStoreTestHarness'
import { useFocusTargetZoomPreview } from './useFocusTargetZoomPreview'

type Camera = { x: number; y: number; zoom: number }

// A stand-in for React Flow's instance with one camera, which `zoomTo` and `setViewport` move.
function createFlow(initial: Camera) {
  const state = { camera: initial }
  const zoomTo = vi.fn((zoom: number) => {
    state.camera = { ...state.camera, zoom }
    return Promise.resolve(true)
  })
  const setViewport = vi.fn((camera: Camera) => {
    state.camera = camera
    return Promise.resolve(true)
  })
  const reactFlow = {
    getViewport: () => state.camera,
    zoomTo,
    setViewport,
  } as unknown as ReactFlowInstance<Node<TerminalNodeData>>
  return { state, zoomTo, setViewport, reactFlow }
}

// The workspace the canvas shows: the store provider is keyed on it, as in the app.
let shownWorkspaceId = 'workspace-a'

afterEach(() => {
  shownWorkspaceId = 'workspace-a'
})

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <CanvasStoreTestProvider workspaceId={shownWorkspaceId}>{children}</CanvasStoreTestProvider>
  )
}

function renderPreview(flow: ReturnType<typeof createFlow>, initial: Props) {
  return renderHook(
    (props: Props) => useFocusTargetZoomPreview({ reactFlow: flow.reactFlow, ...props }),
    {
      initialProps: initial,
      wrapper: Wrapper,
    },
  )
}

type Props = { focusNodeTargetZoom: number; isPreviewing: boolean }

// The settings slider previews the focus-target zoom on the live canvas and restores the camera at
// release. The camera from before the preview is the hook's own memory (#647 S8); nothing else
// holds a copy of it.
describe('useFocusTargetZoomPreview', () => {
  it('zooms on each tick of the slider and moves nothing else', () => {
    const flow = createFlow({ x: -120, y: 40, zoom: 1 })
    const { rerender } = renderPreview(flow, { focusNodeTargetZoom: 1.2, isPreviewing: true })

    expect(flow.zoomTo).toHaveBeenLastCalledWith(1.2, { duration: 0 })

    rerender({ focusNodeTargetZoom: 1.6, isPreviewing: true })

    expect(flow.zoomTo).toHaveBeenCalledTimes(2)
    expect(flow.zoomTo).toHaveBeenLastCalledWith(1.6, { duration: 0 })
    expect(flow.setViewport).not.toHaveBeenCalled()
  })

  it('restores the camera from before the preview at release', () => {
    const flow = createFlow({ x: -120, y: 40, zoom: 1 })
    const { rerender } = renderPreview(flow, { focusNodeTargetZoom: 1.2, isPreviewing: true })
    rerender({ focusNodeTargetZoom: 1.6, isPreviewing: true })
    expect(flow.state.camera.zoom).toBe(1.6)

    rerender({ focusNodeTargetZoom: 1.6, isPreviewing: false })

    expect(flow.setViewport).toHaveBeenCalledTimes(1)
    expect(flow.setViewport).toHaveBeenCalledWith({ x: -120, y: 40, zoom: 1 }, { duration: 0 })
    expect(flow.state.camera).toEqual({ x: -120, y: 40, zoom: 1 })
  })

  it('restores the camera from before the preview, not the one the ticks left, after a pan during the preview', () => {
    const flow = createFlow({ x: -120, y: 40, zoom: 1 })
    const { rerender } = renderPreview(flow, { focusNodeTargetZoom: 1.2, isPreviewing: true })
    flow.state.camera = { x: 900, y: 900, zoom: 1.2 }
    rerender({ focusNodeTargetZoom: 1.4, isPreviewing: true })

    rerender({ focusNodeTargetZoom: 1.4, isPreviewing: false })

    expect(flow.setViewport).toHaveBeenCalledWith({ x: -120, y: 40, zoom: 1 }, { duration: 0 })
  })

  it('restores once: a second release has nothing to restore', () => {
    const flow = createFlow({ x: 5, y: 6, zoom: 0.7 })
    const { rerender } = renderPreview(flow, { focusNodeTargetZoom: 1.2, isPreviewing: true })
    rerender({ focusNodeTargetZoom: 1.2, isPreviewing: false })
    rerender({ focusNodeTargetZoom: 1.5, isPreviewing: false })

    expect(flow.setViewport).toHaveBeenCalledTimes(1)
  })

  it('does not restore or zoom when no preview ran', () => {
    const flow = createFlow({ x: 5, y: 6, zoom: 0.7 })
    const { rerender } = renderPreview(flow, { focusNodeTargetZoom: 1.2, isPreviewing: false })
    rerender({ focusNodeTargetZoom: 1.5, isPreviewing: false })

    expect(flow.zoomTo).not.toHaveBeenCalled()
    expect(flow.setViewport).not.toHaveBeenCalled()
    expect(flow.state.camera).toEqual({ x: 5, y: 6, zoom: 0.7 })
  })

  it('takes a new camera for a second preview', () => {
    const flow = createFlow({ x: 5, y: 6, zoom: 0.7 })
    const { rerender } = renderPreview(flow, { focusNodeTargetZoom: 1.2, isPreviewing: true })
    rerender({ focusNodeTargetZoom: 1.2, isPreviewing: false })
    flow.state.camera = { x: -1, y: -2, zoom: 0.5 }

    rerender({ focusNodeTargetZoom: 1.2, isPreviewing: true })
    rerender({ focusNodeTargetZoom: 1.2, isPreviewing: false })

    expect(flow.setViewport).toHaveBeenLastCalledWith({ x: -1, y: -2, zoom: 0.5 }, { duration: 0 })
  })

  // Carried item 1 of S9: the memory is the camera of one workspace. A preview that spans a switch
  // must give the new workspace its own camera back, never the one the old workspace had.
  describe('across a workspace switch', () => {
    const CAMERA_A = { x: -120, y: 40, zoom: 1 }
    const CAMERA_B = { x: 700, y: -300, zoom: 0.6 }

    it('restores the camera of the workspace it was released in, not the one it started in', () => {
      const flow = createFlow(CAMERA_A)
      const { rerender } = renderPreview(flow, { focusNodeTargetZoom: 1.2, isPreviewing: true })

      // B's entry placed its own camera before the preview's next tick.
      flow.state.camera = CAMERA_B
      shownWorkspaceId = 'workspace-b'
      rerender({ focusNodeTargetZoom: 1.4, isPreviewing: true })
      rerender({ focusNodeTargetZoom: 1.8, isPreviewing: true })
      rerender({ focusNodeTargetZoom: 1.8, isPreviewing: false })

      expect(flow.setViewport).toHaveBeenCalledTimes(1)
      expect(flow.setViewport).toHaveBeenCalledWith(CAMERA_B, { duration: 0 })
      expect(flow.state.camera).toEqual(CAMERA_B)
    })

    it('restores nothing in the new workspace when the preview ended with the switch', () => {
      const flow = createFlow(CAMERA_A)
      const { rerender } = renderPreview(flow, { focusNodeTargetZoom: 1.2, isPreviewing: true })

      flow.state.camera = CAMERA_B
      shownWorkspaceId = 'workspace-b'
      rerender({ focusNodeTargetZoom: 1.2, isPreviewing: false })

      expect(flow.setViewport).not.toHaveBeenCalled()
      expect(flow.state.camera).toEqual(CAMERA_B)
    })

    it('drops the old memory at that release, so a later preview takes its own camera', () => {
      const flow = createFlow(CAMERA_A)
      const { rerender } = renderPreview(flow, { focusNodeTargetZoom: 1.2, isPreviewing: true })
      flow.state.camera = CAMERA_B
      shownWorkspaceId = 'workspace-b'
      rerender({ focusNodeTargetZoom: 1.2, isPreviewing: false })

      flow.state.camera = { x: 5, y: 5, zoom: 0.9 }
      rerender({ focusNodeTargetZoom: 1.3, isPreviewing: true })
      rerender({ focusNodeTargetZoom: 1.3, isPreviewing: false })

      expect(flow.setViewport).toHaveBeenCalledExactlyOnceWith(
        { x: 5, y: 5, zoom: 0.9 },
        { duration: 0 },
      )
    })

    it('does not bring back the camera of a preview that ended in the other workspace', () => {
      const flow = createFlow(CAMERA_A)
      const { rerender } = renderPreview(flow, { focusNodeTargetZoom: 1.2, isPreviewing: true })
      flow.state.camera = CAMERA_B
      shownWorkspaceId = 'workspace-b'
      rerender({ focusNodeTargetZoom: 1.2, isPreviewing: false })

      const cameraAgain = { x: 33, y: 44, zoom: 0.8 }
      flow.state.camera = cameraAgain
      shownWorkspaceId = 'workspace-a'
      rerender({ focusNodeTargetZoom: 1.3, isPreviewing: true })
      rerender({ focusNodeTargetZoom: 1.3, isPreviewing: false })

      expect(flow.setViewport).toHaveBeenCalledExactlyOnceWith(cameraAgain, { duration: 0 })
    })

    it('still restores within one workspace after a round trip with no preview', () => {
      const flow = createFlow(CAMERA_A)
      const { rerender } = renderPreview(flow, { focusNodeTargetZoom: 1.2, isPreviewing: false })
      shownWorkspaceId = 'workspace-b'
      rerender({ focusNodeTargetZoom: 1.2, isPreviewing: false })
      rerender({ focusNodeTargetZoom: 1.5, isPreviewing: true })
      rerender({ focusNodeTargetZoom: 1.5, isPreviewing: false })

      expect(flow.setViewport).toHaveBeenCalledExactlyOnceWith(CAMERA_A, { duration: 0 })
    })
  })
})
