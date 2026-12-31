import { EventEmitter } from 'node:events'
import type { BrowserWindow, WebContents } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebsiteWindowManager } from '../../../src/app/main/websiteWindow/WebsiteWindowManager'
import type { BrowserProfileStore } from '../../../src/contexts/browser/infrastructure/main/BrowserProfileStore'
import {
  resolveBrowserProfileKey,
  shouldPersistPassiveBrowserData,
} from '../../../src/contexts/browser/domain/browserProfileScope'
import { useWebsiteWindowStore } from '../../../src/contexts/workspace/presentation/renderer/store/useWebsiteWindowStore'
import type {
  WebsiteWindowEventPayload,
  WebsiteWindowSessionMode,
} from '../../../src/shared/contracts/dto'

// The real manager reports to the real renderer store; only Electron and the database are fakes.
type PermissionHandler = (
  contents: unknown,
  permission: string,
  callback: (granted: boolean) => void,
  details: { requestingUrl: string },
) => void

const electron = vi.hoisted(() => ({
  handlerByPartition: new Map<string, unknown>(),
  createPage: null as null | ((partition: string) => unknown),
}))

vi.mock('electron', () => {
  class View {
    setVisible() {}
    setBackgroundColor() {}
    setBorderRadius() {}
    addChildView() {}
    removeChildView() {}
  }
  class WebContentsView extends View {
    webContents: unknown
    constructor({ webPreferences }: { webPreferences: { partition: string } }) {
      super()
      this.webContents = electron.createPage?.(webPreferences.partition)
    }
  }
  return {
    View,
    WebContentsView,
    BrowserWindow: { fromWebContents: () => null },
    shell: {},
    session: {
      fromPartition: (partition: string) => ({
        on: () => undefined,
        setPermissionCheckHandler: () => undefined,
        setPermissionRequestHandler: (handler: unknown) => {
          electron.handlerByPartition.set(partition, handler)
        },
      }),
    },
  }
})

const SITE = 'https://example.test'
const PERSIST = 'persistent-storage'

function createPage(partition: string) {
  let destroyed = false
  return Object.assign(new EventEmitter(), {
    partition,
    isDestroyed: () => destroyed,
    isFocused: () => false,
    canGoBack: () => false,
    canGoForward: () => false,
    getURL: () => `${SITE}/`,
    getTitle: () => 'Page',
    loadURL: async () => undefined,
    setWindowOpenHandler: () => undefined,
    close: () => {
      destroyed = true
    },
  })
}
type Page = ReturnType<typeof createPage>

let pages: Page[]
let callbacks: ReturnType<typeof vi.fn>[]
let decisions: Map<string, string>
let openStore: () => Promise<void>
let manager: WebsiteWindowManager
let window: { isDestroyed: () => boolean }

beforeEach(() => {
  vi.useFakeTimers()
  useWebsiteWindowStore.getState().clearAll()
  pages = []
  callbacks = []
  decisions = new Map()
  openStore = async () => undefined
  electron.handlerByPartition.clear()
  electron.createPage = partition => {
    const page = createPage(partition)
    pages.push(page)
    return page
  }
  const profileStore = {
    getPermissionDecision: (scope, origin, permission) =>
      shouldPersistPassiveBrowserData(scope)
        ? (decisions.get(`${resolveBrowserProfileKey(scope)} ${origin} ${permission}`) ?? null)
        : null,
    setPermissionDecision: (scope, origin, permission, decision) => {
      if (shouldPersistPassiveBrowserData(scope)) {
        decisions.set(`${resolveBrowserProfileKey(scope)} ${origin} ${permission}`, decision)
      }
      return null
    },
    recordHistoryVisit: () => undefined,
  } as Partial<BrowserProfileStore> as BrowserProfileStore
  window = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    isFocused: () => true,
    contentView: { addChildView: () => undefined, removeChildView: () => undefined },
    webContents: Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      send: (_channel: string, event: WebsiteWindowEventPayload) =>
        useWebsiteWindowStore.getState().applyEvent(event),
    }),
  })
  manager = new WebsiteWindowManager(window as unknown as BrowserWindow, async () => {
    await openStore()
    return profileStore
  })
  setPolicy(true)
})

afterEach(async () => {
  manager.dispose()
  await settle()
  // Whatever happened to a request, its page got exactly one answer.
  callbacks.forEach(callback => expect(callback).toHaveBeenCalledOnce())
  vi.useRealTimers()
})

function setPolicy(enabled: boolean): void {
  manager.configurePolicy({
    policy: { enabled, maxActiveCount: 4, discardAfterMinutes: 20, keepAliveHosts: [] },
  })
}

/** Runs the promise callbacks and leaves the clock where it is. */
const settle = () => vi.advanceTimersByTimeAsync(0)

function open(nodeId: string, sessionMode: WebsiteWindowSessionMode = 'shared'): Page {
  manager.activate({ nodeId, url: `${SITE}/`, pinned: false, sessionMode, profileId: null })
  return pages.at(-1) as Page
}

function ask(page: Page, permission = PERSIST, origin = SITE) {
  const callback = vi.fn<(granted: boolean) => void>()
  callbacks.push(callback)
  const handler = electron.handlerByPartition.get(page.partition) as PermissionHandler
  handler(page as unknown as WebContents, permission, callback, {
    requestingUrl: `${origin}/some/page`,
  })
  return callback
}

/** What the renderer shows for a node. */
const shown = (nodeId: string) =>
  useWebsiteWindowStore.getState().runtimeByNodeId[nodeId]?.permissionPrompts ?? []

const answer = (promptId: string, decision: 'allow' | 'deny', remember: boolean) =>
  manager.respondPermissionRequest({ promptId, decision, remember })

describe('website permission prompts', () => {
  it('shows the oldest question first and settles only the answered one', async () => {
    const page = open('a')
    const media = ask(page, 'media')
    const persist = ask(page)
    await settle()
    expect(shown('a')).toMatchObject([
      { origin: SITE, permission: 'media' },
      { origin: SITE, permission: PERSIST },
    ])

    answer(shown('a')[0].promptId, 'allow', false)
    expect(media).toHaveBeenCalledExactlyOnceWith(true)
    expect(persist).not.toHaveBeenCalled()
    expect(shown('a')).toMatchObject([{ permission: PERSIST }])
    expect(decisions.size).toBe(0)
  })

  it('takes the prompt away when the page stops waiting after 30 seconds', async () => {
    const callback = ask(open('a'))
    await settle()
    const [{ promptId }] = shown('a')
    await vi.advanceTimersByTimeAsync(29_999)
    expect(callback).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(callback).toHaveBeenCalledExactlyOnceWith(false)
    expect(shown('a')).toEqual([])

    answer(promptId, 'allow', false)
    await settle()
    expect(decisions.size).toBe(0)
  })

  it('stores a remembered answer that crosses the timeout, and settles the question asked again', async () => {
    const page = open('a')
    ask(page)
    await settle()
    const [{ promptId }] = shown('a')
    await vi.advanceTimersByTimeAsync(30_000)
    const again = ask(page)
    await settle()

    answer(promptId, 'allow', true)
    await settle()
    expect([...decisions]).toEqual([[`shared ${SITE} ${PERSIST}`, 'allow']])
    expect(again).toHaveBeenCalledExactlyOnceWith(true)
    expect(shown('a')).toEqual([])
    // Only the first answer to a prompt counts.
    answer(promptId, 'deny', true)
    await settle()
    expect([...decisions.values()]).toEqual(['allow'])
  })

  it('settles every waiting request for the same session, site and permission once remembered', async () => {
    const [first, second, incognito] = [open('a'), open('b'), open('c', 'incognito')]
    const same = [ask(first), ask(second)]
    const other = [ask(first, 'media'), ask(second, PERSIST, 'https://other.test'), ask(incognito)]
    await settle()

    answer(shown('a')[0].promptId, 'allow', true)
    await settle()
    same.forEach(callback => expect(callback).toHaveBeenCalledExactlyOnceWith(true))
    other.forEach(callback => expect(callback).not.toHaveBeenCalled())
    expect(shown('a')).toMatchObject([{ permission: 'media' }])
    expect(shown('b')).toMatchObject([{ origin: 'https://other.test' }])
    expect(shown('c')).toHaveLength(1)

    const later = ask(second)
    await settle()
    expect(later).toHaveBeenCalledExactlyOnceWith(true)
  })

  it('leaves the other window waiting when the answer is not remembered', async () => {
    const [first, second] = [ask(open('a')), ask(open('b'))]
    await settle()
    answer(shown('a')[0].promptId, 'deny', false)
    await settle()
    expect(first).toHaveBeenCalledExactlyOnceWith(false)
    expect(second).not.toHaveBeenCalled()
    expect(shown('b')).toHaveLength(1)
  })

  it('stores nothing in a private session, so its next request asks again', async () => {
    const page = open('a', 'incognito')
    ask(page)
    await settle()
    answer(shown('a')[0].promptId, 'allow', true)
    await settle()
    expect(decisions.size).toBe(0)
    ask(page)
    await settle()
    expect(shown('a')).toHaveLength(1)
  })

  it('joins repeated requests of a page, and each still waits 30 seconds at most', async () => {
    const page = open('a')
    const first = ask(page)
    await settle()
    const prompts = shown('a')
    await vi.advanceTimersByTimeAsync(20_000)
    const [second, third] = [ask(page), ask(page)]
    await vi.advanceTimersByTimeAsync(10_000)
    expect(first).toHaveBeenCalledExactlyOnceWith(false)
    expect(second).not.toHaveBeenCalled()
    // The renderer keeps the very list it has: nothing changed for it.
    expect(shown('a')).toBe(prompts)

    answer(prompts[0].promptId, 'allow', false)
    expect(second).toHaveBeenCalledExactlyOnceWith(true)
    expect(third).toHaveBeenCalledExactlyOnceWith(true)
  })

  it('hides an answered prompt at once and gives its answer to requests made while it is stored', async () => {
    const page = open('a')
    const first = ask(page)
    await settle()
    let stored = () => {}
    const delayed = new Promise<void>(resolve => {
      stored = resolve
    })
    openStore = () => delayed
    const { promptId } = shown('a')[0]
    answer(promptId, 'allow', true)
    expect(shown('a')).toEqual([])
    openStore = async () => undefined
    const second = ask(page)
    await settle()
    expect(shown('a')).toEqual([])
    expect(first).not.toHaveBeenCalled()

    answer(promptId, 'deny', true)
    stored()
    await settle()
    expect(first).toHaveBeenCalledExactlyOnceWith(true)
    expect(second).toHaveBeenCalledExactlyOnceWith(true)
    expect([...decisions.values()]).toEqual(['allow'])
  })

  it('still answers the page when the decision cannot be stored', async () => {
    const callback = ask(open('a'))
    await settle()
    openStore = async () => {
      throw new Error('disk full')
    }
    answer(shown('a')[0].promptId, 'allow', true)
    await settle()
    expect(callback).toHaveBeenCalledExactlyOnceWith(true)
    expect(shown('a')).toEqual([])
  })

  /** A load that ends in an error page. Electron reports it with both events, in this order. */
  const failToOpen = (page: Page, url: string, isMainFrame: boolean) => {
    page.emit('did-fail-provisional-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', url, isMainFrame)
    page.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', url, isMainFrame)
  }

  const endings: [string, (page: Page) => void][] = [
    ['the page navigates or reloads', page => page.emit('did-navigate', {}, `${SITE}/next`)],
    ['an error page replaces it', page => failToOpen(page, `${SITE}/next`, true)],
    ['the page crashes', page => page.emit('render-process-gone', {}, { reason: 'crashed' })],
    ['its contents are destroyed', page => page.emit('destroyed')],
    [
      'the session changes',
      () => manager.setSession({ nodeId: 'a', sessionMode: 'incognito', profileId: null }),
    ],
    ['the page is discarded', () => setPolicy(false)],
    ['the window closes', () => manager.close('a')],
  ]

  it.each(endings)('denies and takes the prompt away when %s', async (_reason, end) => {
    const page = open('a')
    // Discarding captures a snapshot first; the page is gone only after that.
    Object.assign(page, { capturePage: async () => ({ toJPEG: () => Buffer.alloc(0) }) })
    const callback = ask(page)
    await settle()
    const [{ promptId }] = shown('a')
    end(page)
    await settle()
    expect(callback).toHaveBeenCalledExactlyOnceWith(false)
    expect(shown('a')).toEqual([])

    answer(promptId, 'deny', true)
    await settle()
    expect([...decisions.values()]).toEqual(['deny'])
  })

  it.each(endings)(
    'never shows a prompt when %s while the decision is looked up',
    async (_reason, end) => {
      const page = open('a')
      Object.assign(page, { capturePage: async () => ({ toJPEG: () => Buffer.alloc(0) }) })
      let opened = () => {}
      openStore = () =>
        new Promise<void>(resolve => {
          opened = resolve
        })
      const callback = ask(page)
      await settle()
      openStore = async () => undefined
      end(page)
      await settle()
      opened()
      await settle()
      expect(callback).toHaveBeenCalledExactlyOnceWith(false)
      expect(shown('a')).toEqual([])
    },
  )

  it.each<[string, (page: Page) => void]>([
    ['moves within the document', page => page.emit('did-navigate-in-page', {}, `${SITE}/#top`)],
    ['fails to load a frame', page => failToOpen(page, SITE, false)],
    // The document stays and still waits; it only did not load to its end.
    ['stops loading', page => page.emit('did-fail-load', {}, -3, '', SITE, true)],
    ['loses its connection halfway', page => page.emit('did-fail-load', {}, -355, '', SITE, true)],
    ['changes its title', page => page.emit('page-title-updated', {}, 'New title')],
  ])('keeps the prompt while the page %s', async (_reason, change) => {
    const page = open('a')
    const callback = ask(page)
    await settle()
    const prompts = shown('a')
    change(page)
    expect(callback).not.toHaveBeenCalled()
    expect(prompts).toHaveLength(1)
    expect(shown('a')).toBe(prompts)
  })

  it('does not bring a closed node back', async () => {
    const page = open('a')
    ask(page)
    manager.close('a')
    await settle()
    expect(useWebsiteWindowStore.getState().runtimeByNodeId['a']).toBeUndefined()
  })
})
