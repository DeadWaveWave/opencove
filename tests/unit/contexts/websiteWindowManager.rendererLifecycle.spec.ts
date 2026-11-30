import { EventEmitter } from 'node:events'
import type { BrowserWindow, View } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebsiteWindowManager } from '../../../src/app/main/websiteWindow/WebsiteWindowManager'
import { ensureWebsiteWindowRuntime } from '../../../src/app/main/websiteWindow/websiteWindowRuntimeFactory'
import type { WebsiteWindowRuntime } from '../../../src/app/main/websiteWindow/websiteWindowRuntime'

vi.mock('electron', () => ({ View: vi.fn(), WebContentsView: vi.fn(), shell: {} }))

const managers: WebsiteWindowManager[] = []
afterEach(() => {
  managers.splice(0).forEach(manager => manager.dispose())
})

function setup() {
  const webContents = Object.assign(new EventEmitter(), { isDestroyed: () => false, send: vi.fn() })
  const children: View[] = []
  const window = {
    webContents,
    isDestroyed: () => false,
    contentView: {
      children,
      removeChildView: vi.fn((view: View) => {
        const index = children.indexOf(view)
        if (index >= 0) {
          children.splice(index, 1)
        }
      }),
    },
  }
  const manager = new WebsiteWindowManager(window as unknown as BrowserWindow)
  managers.push(manager)
  const runtimes = (manager as unknown as { runtimeByNodeId: Map<string, WebsiteWindowRuntime> })
    .runtimeByNodeId
  for (const [nodeId, lifecycle] of [
    ['active-a', 'active'],
    ['active-b', 'active'],
    ['warm', 'warm'],
    ['cold', 'cold'],
  ] as const) {
    const runtime = ensureWebsiteWindowRuntime({
      runtimeByNodeId: runtimes,
      nodeId,
      desiredUrl: 'https://example.test',
      pinned: false,
      sessionMode: 'shared',
      profileId: null,
    })
    runtime.lifecycle = lifecycle
    if (lifecycle !== 'cold') {
      runtime.hostView = { setVisible: vi.fn() } as unknown as View
      if (lifecycle === 'active') {
        children.push(runtime.hostView)
      }
    }
  }
  return { manager, webContents, children, runtimes }
}

describe('website presentation ends with the host renderer document', () => {
  it.each(['navigation', 'crash'])('parks every active runtime on %s', event => {
    const { webContents, children, runtimes } = setup()
    if (event === 'navigation') {
      webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    } else {
      webContents.emit('render-process-gone', {}, { reason: 'crashed' })
    }
    expect([...runtimes.values()].map(runtime => runtime.lifecycle)).toEqual([
      'warm',
      'warm',
      'warm',
      'cold',
    ])
    expect(children).toEqual([])
    for (const id of ['active-a', 'active-b']) {
      expect(runtimes.get(id)?.hostView?.setVisible).toHaveBeenCalledWith(false)
      expect(runtimes.get(id)?.discardTimer).not.toBeNull()
    }
    expect(runtimes.get('warm')?.hostView?.setVisible).not.toHaveBeenCalled()
    expect(runtimes.get('warm')?.discardTimer).toBeNull()
  })

  it.each([
    { isMainFrame: true, isSameDocument: true },
    { isMainFrame: false, isSameDocument: false },
  ])('ignores navigation that retains the renderer document: %j', details => {
    const { webContents, children, runtimes } = setup()
    webContents.emit('did-start-navigation', details)
    expect([...runtimes.values()].map(runtime => runtime.lifecycle)).toEqual([
      'active',
      'active',
      'warm',
      'cold',
    ])
    expect(children).toHaveLength(2)
    expect(webContents.send).not.toHaveBeenCalled()
  })

  it('removes both host listeners on dispose', () => {
    const { manager, webContents } = setup()
    expect(webContents.listenerCount('did-start-navigation')).toBe(1)
    expect(webContents.listenerCount('render-process-gone')).toBe(1)
    manager.dispose()
    expect(webContents.listenerCount('did-start-navigation')).toBe(0)
    expect(webContents.listenerCount('render-process-gone')).toBe(0)
  })
})
