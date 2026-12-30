import { EventEmitter } from 'node:events'
import type { BrowserWindow, View, WebContents, WebContentsView } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebsiteWindowManager } from '../../../src/app/main/websiteWindow/WebsiteWindowManager'
import {
  findWebsiteWindowNodeIdAcrossManagers,
  registerWebsiteWindowManager,
} from '../../../src/app/main/websiteWindow/websiteWindowManagerRegistry'
import { ensureWebsiteWindowRuntime } from '../../../src/app/main/websiteWindow/websiteWindowRuntimeFactory'
import type { WebsiteWindowRuntime } from '../../../src/app/main/websiteWindow/websiteWindowRuntime'

vi.mock('electron', () => ({ View: vi.fn(), WebContentsView: vi.fn(), shell: {} }))

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup())
})

function createPage(isFocused: boolean) {
  return { isDestroyed: () => false, isFocused: () => isFocused, close: vi.fn() }
}

/** One app window whose keyboard is in the page of `focusedNodeId`, or in the canvas. */
function setup({
  focusedNodeId = null,
  windowFocused = true,
}: {
  focusedNodeId?: string | null
  windowFocused?: boolean
} = {}) {
  const calls: string[] = []
  const window = {
    webContents: Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      send: vi.fn(),
      focus: () => calls.push('focus-host'),
    }),
    isDestroyed: () => false,
    isFocused: () => windowFocused,
    contentView: { removeChildView: () => calls.push('remove-page') },
  }
  const manager = new WebsiteWindowManager(window as unknown as BrowserWindow)
  const unregister = registerWebsiteWindowManager(manager)
  cleanups.push(() => {
    unregister()
    manager.dispose()
  })
  const runtimeByNodeId = (
    manager as unknown as { runtimeByNodeId: Map<string, WebsiteWindowRuntime> }
  ).runtimeByNodeId
  const pages = new Map<string, WebContents>()
  for (const nodeId of ['website-a', 'website-b']) {
    const runtime = ensureWebsiteWindowRuntime({
      runtimeByNodeId,
      nodeId,
      desiredUrl: 'https://example.test',
      pinned: false,
      sessionMode: 'shared',
      profileId: null,
    })
    const page = createPage(nodeId === focusedNodeId) as unknown as WebContents
    pages.set(nodeId, page)
    runtime.hostView = { setVisible: vi.fn(), removeChildView: vi.fn() } as unknown as View
    runtime.view = { webContents: page, setVisible: vi.fn() } as unknown as WebContentsView
  }
  return { manager, calls, page: (nodeId: string) => pages.get(nodeId) as WebContents }
}

describe('website window keyboard owner', () => {
  it('names the window of a page, across app windows', () => {
    const [first, second] = [setup(), setup()]
    expect(findWebsiteWindowNodeIdAcrossManagers(first.page('website-a'))).toBe('website-a')
    expect(findWebsiteWindowNodeIdAcrossManagers(second.page('website-b'))).toBe('website-b')
    expect(
      findWebsiteWindowNodeIdAcrossManagers(createPage(true) as unknown as WebContents),
    ).toBeNull()
  })

  it('returns the keyboard to the canvas before a focused page goes away', () => {
    const { manager, calls } = setup({ focusedNodeId: 'website-a' })
    manager.close('website-a')
    expect(calls).toEqual(['focus-host', 'remove-page'])
  })

  it.each([
    { reason: 'another page has the keyboard', focusedNodeId: 'website-b' },
    { reason: 'the canvas has the keyboard', focusedNodeId: null },
    { reason: 'the app is in the background', focusedNodeId: 'website-a', windowFocused: false },
  ])('leaves the keyboard alone when $reason', ({ focusedNodeId, windowFocused }) => {
    const { manager, calls } = setup({ focusedNodeId, windowFocused })
    manager.close('website-a')
    expect(calls).toEqual(['remove-page'])
  })
})
