import { useLayoutEffect } from 'react'
import { act } from '@testing-library/react'
import { useStoreApi } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import { useCanvasViewportCommit } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useCanvasViewportCommit'
import { VIEWPORT_INTERACTION_SETTLE_MS } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/constants'
import { CANVAS_PENDING_WRITES_FLUSH_EVENT } from '../../../src/contexts/workspace/presentation/renderer/utils/persistence/pendingWritesFlushEvent'
import type { WorkspaceState } from '../../../src/contexts/workspace/presentation/renderer/types'
import {
  createCanvasDocumentHarness,
  renderInCanvasDocument,
  type CanvasDocumentHarness,
} from '../../support/canvasDocumentHarness'

type Camera = { x: number; y: number; zoom: number }
type FlowStore = ReturnType<typeof useStoreApi>

const FRAME_MS = 16

function moveTo(store: FlowStore, camera: Camera): void {
  store.setState({ transform: [camera.x, camera.y, camera.zoom] })
}

function committed(workspaceId: string): Camera {
  const workspace = useAppStore
    .getState()
    .workspaces.find(candidate => candidate.id === workspaceId)
  if (!workspace) {
    throw new Error(`workspace ${workspaceId} is not in the store`)
  }
  return workspace.viewport
}

function addWorkspace(id: string, viewport: Camera): void {
  const [first] = useAppStore.getState().workspaces
  const next: WorkspaceState = { ...first, id, name: id, path: `/tmp/${id}`, viewport }
  useAppStore.setState({ workspaces: [...useAppStore.getState().workspaces, next] })
}

function useBEntry(store: FlowStore, workspaceId: string, enabled: boolean): void {
  // Stands for useViewportNavigation's entry: a layout effect that places B's camera.
  useLayoutEffect(() => {
    if (enabled && workspaceId === 'b') {
      moveTo(store, { x: 700, y: 800, zoom: 0.5 })
    }
  }, [store, workspaceId, enabled])
}

// The commit point of S8 (#647) under the canvas store provider and a React Flow store, with the
// app store and the persist flush behind it. Each row names the mutation it kills.
describe('useCanvasViewportCommit', () => {
  let harness: CanvasDocumentHarness

  beforeEach(() => {
    vi.useFakeTimers()
    harness = createCanvasDocumentHarness({ workspaceId: 'a' })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function mount({
    suspended = false,
    workspaceId = 'a',
  }: {
    suspended?: boolean
    workspaceId?: string
  } = {}) {
    let current = workspaceId
    let isSuspended = suspended
    const rendered = renderInCanvasDocument(
      () => {
        const store = useStoreApi()
        useCanvasViewportCommit({ workspaceId: current, suspended: isSuspended })
        return store
      },
      { workspaceId: () => current },
    )
    return {
      store: rendered.result.current,
      unmount: rendered.unmount,
      switchTo: (id: string): void => {
        current = id
        rendered.rerender()
      },
      setSuspended: (value: boolean): void => {
        isSuspended = value
        rendered.rerender()
      },
    }
  }

  it('writes once after a 30-event pan: the last camera, 220 ms after the last change', () => {
    const mounted = mount()

    for (let step = 1; step <= 30; step += 1) {
      moveTo(mounted.store, { x: -step * 10, y: 0, zoom: 1 })
      vi.advanceTimersByTime(FRAME_MS)
    }
    expect(harness.notifications).not.toHaveBeenCalled()

    vi.advanceTimersByTime(VIEWPORT_INTERACTION_SETTLE_MS - FRAME_MS - 1)
    expect(harness.notifications).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(harness.notifications).toHaveBeenCalledTimes(1)
    expect(committed('a')).toEqual({ x: -300, y: 0, zoom: 1 })
    // the settle commit asks for no flush, as the commits it replaces did not
    expect(harness.flush).not.toHaveBeenCalled()
  })

  it('arms nothing for a new transform that holds an equal camera', () => {
    const mounted = mount()

    mounted.store.setState({ transform: [0, 0, 1] })
    mounted.store.setState({ transform: [0, 0, 1] })
    vi.advanceTimersByTime(VIEWPORT_INTERACTION_SETTLE_MS * 2)

    expect(vi.getTimerCount()).toBe(0)
    expect(harness.notifications).not.toHaveBeenCalled()
    // and a pre-persist event finds nothing pending
    window.dispatchEvent(new Event(CANVAS_PENDING_WRITES_FLUSH_EVENT))
    expect(harness.flush).not.toHaveBeenCalled()
  })

  it('a camera that returns to the committed value is an equal write: no notification, no flush', () => {
    const mounted = mount()

    moveTo(mounted.store, { x: 40, y: 0, zoom: 1 })
    moveTo(mounted.store, { x: 0, y: 0, zoom: 1 })
    window.dispatchEvent(new Event(CANVAS_PENDING_WRITES_FLUSH_EVENT))
    vi.advanceTimersByTime(VIEWPORT_INTERACTION_SETTLE_MS)

    expect(harness.notifications).not.toHaveBeenCalled()
    expect(harness.flush).not.toHaveBeenCalled()
  })

  describe('a switch before the settle', () => {
    beforeEach(() => {
      addWorkspace('b', { x: 700, y: 800, zoom: 0.5 })
      harness.notifications.mockClear()
    })

    it('writes A its own camera, leaves B untouched, and a later change writes B', () => {
      const mounted = mount()

      moveTo(mounted.store, { x: -120, y: -30, zoom: 1.5 })
      mounted.switchTo('b')

      expect(committed('a')).toEqual({ x: -120, y: -30, zoom: 1.5 })
      expect(committed('b')).toEqual({ x: 700, y: 800, zoom: 0.5 })
      // B's entry moves the camera to B's own, inside A's settle window. A's timer died with A's
      // session: it must not carry B's camera into A when it would have fired.
      moveTo(mounted.store, { x: 700, y: 800, zoom: 0.5 })
      vi.advanceTimersByTime(VIEWPORT_INTERACTION_SETTLE_MS * 2)
      expect(committed('a')).toEqual({ x: -120, y: -30, zoom: 1.5 })
      expect(committed('b')).toEqual({ x: 700, y: 800, zoom: 0.5 })

      // a later change of the camera shown for B writes B
      moveTo(mounted.store, { x: 710, y: 800, zoom: 0.5 })
      vi.advanceTimersByTime(VIEWPORT_INTERACTION_SETTLE_MS)

      expect(committed('b')).toEqual({ x: 710, y: 800, zoom: 0.5 })
      expect(committed('a')).toEqual({ x: -120, y: -30, zoom: 1.5 })
    })

    it('does not arm for the equal transform that stopping an animation emits', () => {
      const mounted = mount()

      mounted.switchTo('b')
      const [x, y, zoom] = mounted.store.getState().transform
      mounted.store.setState({ transform: [x, y, zoom] })
      vi.advanceTimersByTime(VIEWPORT_INTERACTION_SETTLE_MS * 2)

      expect(harness.notifications).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)
    })

    it('writes the camera the store holds when the commit runs, not the last payload it saw', () => {
      const mounted = mount()

      moveTo(mounted.store, { x: -50, y: 0, zoom: 1 })
      // a change no subscriber was told about: only a commit that reads the store sees it
      mounted.store.getState().transform = [-75, 0, 1]
      mounted.switchTo('b')

      expect(committed('a')).toEqual({ x: -75, y: 0, zoom: 1 })
    })
  })

  // Why the commit point is a layout effect: B's entry places B's camera in a layout effect of the
  // same commit as the switch, and A's cleanup must read React Flow before that. With a passive
  // effect A's subscription is still live when the entry moves the camera, and A's cleanup then
  // writes B's camera into A. The entry is declared once after and once before the commit point.
  function mountWithEntry(entryFirst: boolean) {
    let current = 'a'
    const rendered = renderInCanvasDocument(
      () => {
        const store = useStoreApi()
        const workspaceId = current
        useBEntry(store, workspaceId, entryFirst)
        useCanvasViewportCommit({ workspaceId, suspended: false })
        useBEntry(store, workspaceId, !entryFirst)
        return store
      },
      { workspaceId: () => current },
    )
    return {
      store: rendered.result.current,
      switchTo: (id: string): void => {
        current = id
        rendered.rerender()
      },
    }
  }

  describe.each([true, false])(
    'B entry moves the camera in the switch commit (entry first: %s)',
    entryFirst => {
      it("writes A the camera shown for A, and leaves B's own", () => {
        addWorkspace('b', { x: 700, y: 800, zoom: 0.5 })
        const mounted = mountWithEntry(entryFirst)

        moveTo(mounted.store, { x: -120, y: -30, zoom: 1.5 })
        mounted.switchTo('b')
        vi.advanceTimersByTime(VIEWPORT_INTERACTION_SETTLE_MS * 2)

        expect(committed('a')).toEqual({ x: -120, y: -30, zoom: 1.5 })
        expect(committed('b')).toEqual({ x: 700, y: 800, zoom: 0.5 })
      })
    },
  )

  // A cleanup that writes whatever React Flow shows, even with nothing pending, commits the preview
  // camera when the suspended session ends (the camera has not been restored yet at that point).
  it('a session that ends with nothing pending writes nothing, not even a camera it did not arm for', () => {
    const mounted = mount({ suspended: true })

    moveTo(mounted.store, { x: -300, y: -240, zoom: 1.6 })
    mounted.setSuspended(false)

    expect(committed('a')).toEqual({ x: 0, y: 0, zoom: 1 })
    expect(harness.notifications).not.toHaveBeenCalled()
  })

  it('writes a pending camera when the canvas unmounts', () => {
    const mounted = mount()

    moveTo(mounted.store, { x: 15, y: 25, zoom: 0.75 })
    mounted.unmount()

    expect(committed('a')).toEqual({ x: 15, y: 25, zoom: 0.75 })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('writes nothing for a workspace that is gone', () => {
    const mounted = mount()

    moveTo(mounted.store, { x: 15, y: 25, zoom: 0.75 })
    useAppStore.setState({ workspaces: [], activeWorkspaceId: null })
    expect(() => mounted.unmount()).not.toThrow()
    expect(useAppStore.getState().workspaces).toEqual([])
  })

  describe('the pre-persist event', () => {
    it('writes a pending camera synchronously with a flush', () => {
      const mounted = mount()

      moveTo(mounted.store, { x: -60, y: 5, zoom: 1.25 })
      expect(harness.flush).not.toHaveBeenCalled()

      act(() => {
        window.dispatchEvent(new Event(CANVAS_PENDING_WRITES_FLUSH_EVENT))
      })

      expect(committed('a')).toEqual({ x: -60, y: 5, zoom: 1.25 })
      expect(harness.flush).toHaveBeenCalledTimes(1)
      // the settle timer died with the commit: no second write
      vi.advanceTimersByTime(VIEWPORT_INTERACTION_SETTLE_MS)
      expect(harness.notifications).toHaveBeenCalledTimes(1)
      expect(harness.flush).toHaveBeenCalledTimes(1)
    })

    it('writes nothing when nothing is pending', () => {
      mount()

      window.dispatchEvent(new Event(CANVAS_PENDING_WRITES_FLUSH_EVENT))

      expect(harness.notifications).not.toHaveBeenCalled()
      expect(harness.flush).not.toHaveBeenCalled()
    })

    it('stops answering once the canvas has left the workspace', () => {
      addWorkspace('b', { x: 1, y: 2, zoom: 1 })
      const mounted = mount()

      mounted.switchTo('b')
      window.dispatchEvent(new Event(CANVAS_PENDING_WRITES_FLUSH_EVENT))

      expect(harness.flush).not.toHaveBeenCalled()
    })
  })

  describe('while suspended (the focus-target zoom preview)', () => {
    it('writes nothing for camera changes, and arms again when it resumes', () => {
      const mounted = mount({ suspended: true })

      for (let step = 1; step <= 5; step += 1) {
        moveTo(mounted.store, { x: 0, y: 0, zoom: 1 + step / 10 })
        vi.advanceTimersByTime(FRAME_MS)
      }
      vi.advanceTimersByTime(VIEWPORT_INTERACTION_SETTLE_MS * 2)
      expect(harness.notifications).not.toHaveBeenCalled()
      expect(committed('a')).toEqual({ x: 0, y: 0, zoom: 1 })

      // as in the app: the commit point re-arms in the layout phase, and the preview (a passive
      // effect) restores the camera afterwards. The suspended session's cleanup must not write the
      // preview camera, and the restore is an equal camera.
      mounted.setSuspended(false)
      moveTo(mounted.store, { x: 0, y: 0, zoom: 1 })
      vi.advanceTimersByTime(VIEWPORT_INTERACTION_SETTLE_MS * 2)
      expect(harness.notifications).not.toHaveBeenCalled()

      moveTo(mounted.store, { x: 90, y: 0, zoom: 1 })
      vi.advanceTimersByTime(VIEWPORT_INTERACTION_SETTLE_MS)
      expect(committed('a')).toEqual({ x: 90, y: 0, zoom: 1 })
    })

    it('writes a pending camera at the moment it suspends, and not a preview camera', () => {
      const mounted = mount()

      moveTo(mounted.store, { x: 33, y: 0, zoom: 1 })
      mounted.setSuspended(true)
      expect(committed('a')).toEqual({ x: 33, y: 0, zoom: 1 })

      moveTo(mounted.store, { x: 33, y: 0, zoom: 2 })
      vi.advanceTimersByTime(VIEWPORT_INTERACTION_SETTLE_MS * 2)
      window.dispatchEvent(new Event(CANVAS_PENDING_WRITES_FLUSH_EVENT))
      expect(committed('a')).toEqual({ x: 33, y: 0, zoom: 1 })
    })
  })
})
