import React from 'react'
import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebsiteNode } from '@contexts/workspace/presentation/renderer/components/WebsiteNode'
import type { WebsiteNodeProps } from '@contexts/workspace/presentation/renderer/components/WebsiteNode.types'
import { useWebsiteWindowStore } from '@contexts/workspace/presentation/renderer/store/useWebsiteWindowStore'

vi.mock('@xyflow/react', () => ({
  useStoreApi: () => ({ getState: () => ({ transform: [0, 0, 1] }), subscribe: () => () => {} }),
  useStore: (selector: (state: unknown) => unknown) => selector({ transform: [0, 0, 1] }),
}))

function reportLiveUrl(nodeId: string, url: string): void {
  act(() => {
    useWebsiteWindowStore.getState().applyEvent({
      type: 'state',
      nodeId,
      lifecycle: 'active',
      isOccluded: false,
      url,
      title: 'Page',
      isLoading: false,
      canGoBack: false,
      canGoForward: false,
      faviconUrl: null,
      permissionPrompts: [],
    })
  })
}

function createProps(overrides: Partial<WebsiteNodeProps>): WebsiteNodeProps {
  return {
    nodeId: 'website-1',
    title: 'Preview',
    url: 'http://127.0.0.1/a',
    pinned: false,
    sessionMode: 'shared',
    profileId: null,
    browserMode: 'native',
    browserDefaultMode: 'native',
    browserSearchEngine: 'google',
    isFullscreen: false,
    previousFrame: null,
    labelColor: null,
    position: { x: 0, y: 0 },
    width: 640,
    height: 480,
    onClose: vi.fn(),
    onResize: vi.fn(),
    onUrlCommit: vi.fn(),
    onPinnedChange: vi.fn(),
    onSessionChange: vi.fn(),
    onModeChange: vi.fn(),
    onFullscreenChange: vi.fn(),
    ...overrides,
  }
}

describe('WebsiteNode document URL and live view', () => {
  const websiteWindow = {
    activate: vi.fn().mockResolvedValue(undefined),
    navigate: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    deactivate: vi.fn().mockResolvedValue(undefined),
    setBounds: vi.fn(),
    setPinned: vi.fn().mockResolvedValue(undefined),
    setSession: vi.fn().mockResolvedValue(undefined),
  }

  beforeEach(() => {
    Object.values(websiteWindow).forEach(fn => fn.mockClear())
    window.opencoveApi = { websiteWindow } as never
    vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
  })

  afterEach(() => {
    useWebsiteWindowStore.getState().clearAll()
    vi.restoreAllMocks()
  })

  it('navigates the live view to a URL written from outside instead of reverting it', () => {
    const onUrlCommit = vi.fn()
    const view = render(<WebsiteNode {...createProps({ onUrlCommit })} />)
    reportLiveUrl('website-1', 'http://127.0.0.1/a')
    expect(onUrlCommit).not.toHaveBeenCalled()

    view.rerender(<WebsiteNode {...createProps({ onUrlCommit, url: 'http://127.0.0.1/b' })} />)

    expect(onUrlCommit).not.toHaveBeenCalledWith('http://127.0.0.1/a')
    expect(websiteWindow.navigate).toHaveBeenCalledWith({
      nodeId: 'website-1',
      url: 'http://127.0.0.1/b',
    })

    reportLiveUrl('website-1', 'http://127.0.0.1/b')
    expect(onUrlCommit).not.toHaveBeenCalled()
  })

  it('still lets in-page navigation update the document URL', () => {
    const onUrlCommit = vi.fn()
    render(<WebsiteNode {...createProps({ onUrlCommit })} />)
    reportLiveUrl('website-1', 'http://127.0.0.1/a')
    reportLiveUrl('website-1', 'http://127.0.0.1/a/next')

    expect(onUrlCommit).toHaveBeenCalledWith('http://127.0.0.1/a/next')
    expect(websiteWindow.navigate).not.toHaveBeenCalled()
  })

  it('applies a pinned or session change written from outside to the live view once', () => {
    const view = render(<WebsiteNode {...createProps({})} />)
    view.rerender(<WebsiteNode {...createProps({ pinned: true })} />)
    expect(websiteWindow.setPinned).toHaveBeenCalledTimes(1)
    expect(websiteWindow.setPinned).toHaveBeenCalledWith({ nodeId: 'website-1', pinned: true })

    view.rerender(<WebsiteNode {...createProps({ pinned: true, sessionMode: 'incognito' })} />)
    expect(websiteWindow.setSession).toHaveBeenCalledTimes(1)
    expect(websiteWindow.setSession).toHaveBeenCalledWith({
      nodeId: 'website-1',
      sessionMode: 'incognito',
      profileId: null,
    })
  })
})
