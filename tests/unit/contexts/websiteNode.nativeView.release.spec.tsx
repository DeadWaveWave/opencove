import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useWebsiteNodeNativeView } from '@contexts/workspace/presentation/renderer/components/WebsiteNode.nativeView'
import { useWebsiteWindowStore } from '@contexts/workspace/presentation/renderer/store/useWebsiteWindowStore'

const flowStore = { getState: () => ({ transform: [0, 0, 1] }), subscribe: () => () => {} }
vi.mock('@xyflow/react', () => ({ useStoreApi: () => flowStore }))

const activate = vi.fn().mockResolvedValue(undefined)
const deactivate = vi.fn().mockResolvedValue(undefined)
const close = vi.fn().mockResolvedValue(undefined)
type Props = Parameters<typeof useWebsiteNodeNativeView>[0]
let props: Props

beforeEach(() => {
  vi.clearAllMocks()
  useWebsiteWindowStore.getState().clearAll()
  window.opencoveApi = {
    websiteWindow: { activate, deactivate, close, setBounds: vi.fn() },
  } as never
  vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
  const viewport = document.createElement('div')
  vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 320, 200))
  props = {
    nodeId: 'website-release',
    desiredUrl: 'https://example.test',
    pinned: false,
    sessionMode: 'shared',
    profileId: null,
    enabled: true,
    lifecycle: 'active',
    isOccluded: false,
    viewportRef: { current: viewport },
    presentationHidden: false,
  }
})

afterEach(() => {
  cleanup()
  useWebsiteWindowStore.getState().clearAll()
  vi.restoreAllMocks()
})

describe('website native presentation ownership', () => {
  it('releases an active presentation only on unmount, using the latest lifecycle', () => {
    const hook = renderHook(useWebsiteNodeNativeView, {
      initialProps: { ...props, lifecycle: 'cold' } as Props,
    })
    hook.rerender(props)
    hook.rerender({ ...props, desiredUrl: 'https://changed.test', isOccluded: true })
    expect(deactivate).not.toHaveBeenCalled()
    hook.unmount()
    expect(deactivate).toHaveBeenCalledExactlyOnceWith({ nodeId: props.nodeId })
    expect(useWebsiteWindowStore.getState().takeResumeOnMount(props.nodeId)).toBe(true)
    expect(close).not.toHaveBeenCalled()
  })

  it.each(['warm', 'cold'] as const)('does nothing when unmounted %s', lifecycle => {
    const hook = renderHook(useWebsiteNodeNativeView, { initialProps: props })
    hook.rerender({ ...props, lifecycle })
    hook.unmount()
    expect(deactivate).not.toHaveBeenCalled()
    expect(useWebsiteWindowStore.getState().takeResumeOnMount(props.nodeId)).toBe(false)
  })

  it('releases a newly collapsed presentation without recording a wake intent', () => {
    const hook = renderHook(useWebsiteNodeNativeView, { initialProps: props })
    hook.rerender({ ...props, presentationHidden: true })
    hook.unmount()
    expect(deactivate).toHaveBeenCalledExactlyOnceWith({ nodeId: props.nodeId })
    expect(useWebsiteWindowStore.getState().takeResumeOnMount(props.nodeId)).toBe(false)
  })

  it('resumes once after layout even while occluded, without waiting for deactivation', () => {
    deactivate.mockImplementationOnce(() => new Promise(() => {}))
    const first = renderHook(useWebsiteNodeNativeView, { initialProps: props })
    first.unmount()
    const next = renderHook(useWebsiteNodeNativeView, {
      initialProps: { ...props, lifecycle: 'warm', isOccluded: true } as Props,
    })
    next.rerender({ ...props, isOccluded: false })
    expect(activate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        nodeId: props.nodeId,
        url: props.desiredUrl,
        bounds: { x: 10, y: 10, width: 320, height: 200 },
      }),
    )
    expect(deactivate.mock.invocationCallOrder[0]).toBeLessThan(
      activate.mock.invocationCallOrder[0],
    )
    expect(useWebsiteWindowStore.getState().takeResumeOnMount(props.nodeId)).toBe(false)
  })

  it.each([{ enabled: false }, { presentationHidden: true }, { desiredUrl: '  ' }])(
    'consumes an ineligible mount intent without waking: %j',
    overrides => {
      useWebsiteWindowStore.getState().markResumeOnMount(props.nodeId)
      const hook = renderHook(useWebsiteNodeNativeView, {
        initialProps: { ...props, ...overrides, lifecycle: 'warm' } as Props,
      })
      hook.rerender({ ...props, lifecycle: 'warm' })
      expect(activate).not.toHaveBeenCalled()
      expect(useWebsiteWindowStore.getState().takeResumeOnMount(props.nodeId)).toBe(false)
    },
  )
})
