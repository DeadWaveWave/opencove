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
  details: { requestingUrl: string; isMainFrame: boolean; mediaTypes?: string[] },
) => void
type PermissionCheckHandler = (
  contents: unknown,
  permission: string,
  requestingOrigin: string,
  details: { mediaType?: string },
) => boolean

const electron = vi.hoisted(() => ({
  handlerByPartition: new Map<string, unknown>(),
  checkHandlerByPartition: new Map<string, unknown>(),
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
        setPermissionCheckHandler: (handler: unknown) => {
          electron.checkHandlerByPartition.set(partition, handler)
        },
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
    mainFrame: { framesInSubtree: [] as { url: string; origin: string; parent: unknown }[] },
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
  electron.checkHandlerByPartition.clear()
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

/** A frame of the page asks. A sandboxed one has the origin "null", whatever its address is. */
function ask(
  page: Page,
  permission = PERSIST,
  origin = SITE,
  mediaTypes?: string[],
  requestingUrl = `${origin}/some/page`,
) {
  const callback = vi.fn<(granted: boolean) => void>()
  callbacks.push(callback)
  const handler = electron.handlerByPartition.get(page.partition) as PermissionHandler
  page.mainFrame.framesInSubtree = [{ url: requestingUrl, origin, parent: page.mainFrame }]
  handler(page as unknown as WebContents, permission, callback, {
    requestingUrl,
    isMainFrame: false,
    mediaTypes,
  })
  return callback
}

/** What the page reads when it looks at its permission. */
function look(
  page: Page,
  permission = PERSIST,
  { origin = SITE, mediaType, byWorker = false }: Look = {},
): boolean {
  const handler = electron.checkHandlerByPartition.get(page.partition) as PermissionCheckHandler
  return handler(byWorker ? null : page, permission, origin === '' ? '' : `${origin}/`, {
    mediaType,
  })
}
type Look = { origin?: string; mediaType?: string; byWorker?: boolean }

/** What the renderer shows for a node. */
const shown = (nodeId: string) =>
  useWebsiteWindowStore.getState().runtimeByNodeId[nodeId]?.permissionPrompts ?? []

const answer = (promptId: string, decision: 'allow' | 'deny', remember: boolean) =>
  manager.respondPermissionRequest({ promptId, decision, remember })

describe('website permission prompts', () => {
  it('shows the oldest question first and settles only the answered one', async () => {
    const page = open('a')
    const location = ask(page, 'geolocation')
    const persist = ask(page)
    await settle()
    expect(shown('a')).toMatchObject([
      { origin: SITE, permissions: ['geolocation'], canRemember: true },
      { origin: SITE, permissions: [PERSIST], canRemember: true },
    ])

    answer(shown('a')[0].promptId, 'allow', false)
    expect(location).toHaveBeenCalledExactlyOnceWith(true)
    expect(persist).not.toHaveBeenCalled()
    expect(shown('a')).toMatchObject([{ permissions: [PERSIST] }])
    expect(decisions.size).toBe(0)
  })

  it('takes the prompt away when the page stops waiting after 5 minutes', async () => {
    const callback = ask(open('a'))
    await settle()
    const [{ promptId }] = shown('a')
    await vi.advanceTimersByTimeAsync(5 * 60_000 - 1)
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
    await vi.advanceTimersByTimeAsync(5 * 60_000)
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
    const other = [
      ask(first, 'geolocation'),
      ask(second, PERSIST, 'https://other.test'),
      ask(incognito),
    ]
    await settle()

    answer(shown('a')[0].promptId, 'allow', true)
    await settle()
    same.forEach(callback => expect(callback).toHaveBeenCalledExactlyOnceWith(true))
    other.forEach(callback => expect(callback).not.toHaveBeenCalled())
    expect(shown('a')).toMatchObject([{ permissions: ['geolocation'] }])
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

  it('never remembers an answer in a private session, whatever the caller sends', async () => {
    const [page, otherPage] = [open('a', 'incognito'), open('b', 'incognito')]
    const [first, second] = [ask(page), ask(otherPage)]
    await settle()
    expect(shown('a')).toMatchObject([{ canRemember: false }])

    answer(shown('a')[0].promptId, 'allow', true)
    await settle()
    expect(first).toHaveBeenCalledExactlyOnceWith(true)
    expect(decisions.size).toBe(0)
    // Both windows share one session, but a yes counts only where it was given.
    expect(second).not.toHaveBeenCalled()
    expect(shown('b')).toHaveLength(1)

    ask(page)
    await settle()
    expect(shown('a')).toHaveLength(1)
  })

  it('asks for a sandboxed page as for a stranger, though it has the address of an allowed site', async () => {
    decisions.set(`shared ${SITE} notifications`, 'allow')
    const page = open('a')
    const sandboxed = ask(page, 'notifications', 'null', undefined, `${SITE}/upload.html`)
    await settle()
    expect(sandboxed).not.toHaveBeenCalled()
    expect(shown('a')).toMatchObject([{ origin: SITE, canRemember: false }])

    answer(shown('a')[0].promptId, 'deny', true)
    await settle()
    expect([...decisions.values()]).toEqual(['allow'])
    // The site itself keeps what it was allowed.
    const site = ask(page, 'notifications')
    await settle()
    expect(site).toHaveBeenCalledExactlyOnceWith(true)
  })

  it('keeps a yes to content without an origin to that one question', async () => {
    const page = open('a')
    const [first, second] = [
      ask(page, 'notifications', 'null', undefined, 'about:srcdoc'),
      ask(page, 'notifications', 'null', undefined, 'https://other.test/ad'),
    ]
    await settle()
    // Content without an address has no name that a person could know.
    expect(shown('a')).toMatchObject([
      { origin: null, canRemember: false },
      { origin: 'https://other.test', canRemember: false },
    ])

    answer(shown('a')[0].promptId, 'allow', true)
    await settle()
    expect(first).toHaveBeenCalledExactlyOnceWith(true)
    expect(second).not.toHaveBeenCalled()
    expect(decisions.size).toBe(0)
    ask(page, 'notifications', 'null', undefined, 'about:srcdoc')
    await settle()
    expect(shown('a')).toHaveLength(2)
  })

  it('asks for camera and microphone by name, and an answer about one leaves the other open', async () => {
    const [first, second] = [open('a'), open('b')]
    const microphone = ask(first, 'media', SITE, ['audio'])
    const both = ask(second, 'media', SITE, ['audio', 'video'])
    await settle()
    expect(shown('a')).toMatchObject([{ permissions: ['microphone'] }])
    expect(shown('b')).toMatchObject([{ permissions: ['camera', 'microphone'] }])

    answer(shown('a')[0].promptId, 'allow', true)
    await settle()
    expect(microphone).toHaveBeenCalledExactlyOnceWith(true)
    expect(both).not.toHaveBeenCalled()

    // What is decided already is not asked again.
    const later = ask(first, 'media', SITE, ['audio', 'video'])
    await settle()
    expect(shown('a')).toMatchObject([{ permissions: ['camera'] }])
    answer(shown('a')[0].promptId, 'allow', true)
    await settle()
    expect(later).toHaveBeenCalledExactlyOnceWith(true)
    expect(both).toHaveBeenCalledExactlyOnceWith(true)
    expect([...decisions]).toEqual([
      [`shared ${SITE} microphone`, 'allow'],
      [`shared ${SITE} camera`, 'allow'],
    ])
  })

  it('refuses camera and microphone together once one of them is denied', async () => {
    const page = open('a')
    const [both, camera] = [
      ask(page, 'media', SITE, ['audio', 'video']),
      ask(page, 'media', SITE, ['video']),
    ]
    await settle()
    answer(shown('a')[1].promptId, 'deny', true)
    await settle()
    expect(camera).toHaveBeenCalledExactlyOnceWith(false)
    expect(both).toHaveBeenCalledExactlyOnceWith(false)
    expect(shown('a')).toEqual([])
  })

  it('asks again where an older version remembered only "media", which names no device', async () => {
    decisions.set(`shared ${SITE} media`, 'allow')
    ask(open('a'), 'media', SITE, ['video'])
    await settle()
    expect(shown('a')).toMatchObject([{ permissions: ['camera'] }])
  })

  it('joins repeated requests of a page, and each still waits 5 minutes at most', async () => {
    const page = open('a')
    const first = ask(page)
    await settle()
    const prompts = shown('a')
    await vi.advanceTimersByTimeAsync(4 * 60_000)
    const [second, third] = [ask(page), ask(page)]
    await vi.advanceTimersByTimeAsync(60_000)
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

  it('tells a page that it is allowed only after a person said so, and until the page is gone', async () => {
    const page = open('a')
    await settle()
    expect(look(page)).toBe(false)

    ask(page)
    await settle()
    expect(look(page)).toBe(false)
    answer(shown('a')[0].promptId, 'allow', false)
    expect(look(page)).toBe(true)
    expect(look(page, 'geolocation')).toBe(false)

    // The next request is a new question, and its answer is the one that counts.
    ask(page)
    await settle()
    answer(shown('a')[0].promptId, 'deny', false)
    expect(look(page)).toBe(false)

    ask(page)
    await settle()
    answer(shown('a')[0].promptId, 'allow', false)
    page.emit('did-navigate', {}, `${SITE}/next`)
    expect(look(page)).toBe(false)
  })

  it('tells every page of the site in the session what is remembered, and nobody else', async () => {
    const [page, sameSite, incognito] = [open('a'), open('b'), open('c', 'incognito')]
    manager.activate({
      nodeId: 'd',
      url: `${SITE}/`,
      pinned: false,
      sessionMode: 'profile',
      profileId: 'work',
    })
    const profile = pages.at(-1) as Page
    ask(page)
    await settle()
    answer(shown('a')[0].promptId, 'allow', true)
    await settle()

    page.emit('did-navigate', {}, `${SITE}/next`)
    expect(look(page)).toBe(true)
    expect(look(sameSite)).toBe(true)
    expect(look(sameSite, PERSIST, { byWorker: true })).toBe(true)
    // A frame of another site in this page, and a frame without an origin.
    expect(look(page, PERSIST, { origin: 'https://other.test' })).toBe(false)
    expect(look(page, PERSIST, { origin: '' })).toBe(false)
    expect(look(incognito)).toBe(false)
    expect(look(incognito, PERSIST, { byWorker: true })).toBe(false)
    expect(look(profile)).toBe(false)

    ask(page, 'geolocation')
    await settle()
    answer(shown('a')[0].promptId, 'deny', true)
    await settle()
    expect(look(page, 'geolocation')).toBe(false)
  })

  it('tells a page what was remembered before the app started, before the page asks', async () => {
    decisions.set(`shared ${SITE} ${PERSIST}`, 'allow')
    const page = open('a')
    // The first script of a page cannot run before this: the page has to load first.
    await settle()
    expect(look(page)).toBe(true)
  })

  it('takes a yes for one page back when the site is refused for good in another window', async () => {
    const [page, otherPage] = [open('a'), open('b')]
    ask(page)
    await settle()
    answer(shown('a')[0].promptId, 'allow', false)
    expect(look(page)).toBe(true)

    ask(otherPage)
    await settle()
    answer(shown('b')[0].promptId, 'deny', true)
    await settle()
    expect(look(page)).toBe(false)
  })

  it('keeps an answer in a private window to the page that got it', async () => {
    const [page, otherPage] = [open('a', 'incognito'), open('b', 'incognito')]
    ask(page)
    await settle()
    answer(shown('a')[0].promptId, 'allow', true)
    expect(look(page)).toBe(true)
    expect(look(page, PERSIST, { origin: 'https://other.test' })).toBe(false)
    expect(look(otherPage)).toBe(false)
    expect(look(page, PERSIST, { byWorker: true })).toBe(false)
  })

  it('tells a page about the device it was allowed, not about the other one', async () => {
    const page = open('a')
    ask(page, 'media', SITE, ['audio'])
    await settle()
    answer(shown('a')[0].promptId, 'allow', false)
    expect(look(page, 'media', { mediaType: 'audio' })).toBe(true)
    expect(look(page, 'media', { mediaType: 'video' })).toBe(false)
    // Turning and zooming the camera: no question names it, not even the one about the camera.
    ask(page, 'media', SITE, ['video'])
    await settle()
    answer(shown('a')[0].promptId, 'allow', false)
    expect(look(page, 'media', { mediaType: 'video' })).toBe(true)
    expect(look(page, 'media')).toBe(false)
  })

  it('names both devices when a request does not say which one it wants', async () => {
    ask(open('a'), 'media')
    await settle()
    expect(shown('a')).toMatchObject([{ permissions: ['camera', 'microphone'] }])
  })

  it('knows the one answer about MIDI by both names that a page can look for', async () => {
    const page = open('a')
    ask(page, 'midiSysex')
    await settle()
    expect(look(page, 'midi')).toBe(false)
    answer(shown('a')[0].promptId, 'allow', false)
    expect(look(page, 'midi')).toBe(true)
    expect(look(page, 'midiSysex')).toBe(true)
  })

  it('never says yes for a file: that answer alone would let the page overwrite it', async () => {
    decisions.set(`shared ${SITE} fileSystem`, 'allow')
    const page = open('a')
    ask(page, 'fileSystem')
    await settle()
    expect(look(page, 'fileSystem')).toBe(false)
    expect(look(page, 'fileSystem', { byWorker: true })).toBe(false)
  })

  it('shows the notifications of a page that may show them without a question for each', async () => {
    const page = open('a', 'incognito')
    ask(page, 'notifications')
    await settle()
    answer(shown('a')[0].promptId, 'allow', false)
    const shownByPage = ask(page, 'notifications')
    await settle()
    expect(shownByPage).toHaveBeenCalledExactlyOnceWith(true)
    expect(shown('a')).toEqual([])

    page.emit('did-navigate', {}, `${SITE}/next`)
    ask(page, 'notifications')
    await settle()
    expect(shown('a')).toHaveLength(1)
  })

  it('does not bring a closed node back', async () => {
    const page = open('a')
    ask(page)
    manager.close('a')
    await settle()
    expect(useWebsiteWindowStore.getState().runtimeByNodeId['a']).toBeUndefined()
  })
})
