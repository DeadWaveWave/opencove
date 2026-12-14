import { describe, expect, it } from 'vitest'
import { resolveWebsiteUrlSync } from '@contexts/workspace/presentation/renderer/components/WebsiteNode.urlSync'
import { stepWebsiteLiveSync } from '@contexts/workspace/presentation/renderer/components/WebsiteNode.liveSync'
import {
  noteLiveNavigation,
  observeLiveNavigationLoad,
  settleLiveNavigation,
  readLiveNavigationUrl,
  resetLiveNavigationsForTests,
  wasLiveNavigationJustRequested,
} from '@contexts/workspace/presentation/renderer/utils/websiteLiveNavigation'

const A = 'http://127.0.0.1/a'
const B = 'http://127.0.0.1/b'

describe('resolveWebsiteUrlSync', () => {
  it('does nothing while the document and the live page agree or the page reported nothing', () => {
    expect(
      resolveWebsiteUrlSync({
        previous: null,
        current: { documentUrl: A, liveUrl: A },
        requestedUrl: null,
      }),
    ).toEqual({ kind: 'none' })
    expect(
      resolveWebsiteUrlSync({
        previous: { documentUrl: A, liveUrl: '' },
        current: { documentUrl: B, liveUrl: '' },
        requestedUrl: null,
      }),
    ).toEqual({ kind: 'none' })
    expect(
      resolveWebsiteUrlSync({
        previous: { documentUrl: '', liveUrl: A },
        current: { documentUrl: '', liveUrl: B },
        requestedUrl: null,
      }),
    ).toEqual({ kind: 'none' })
  })

  it('navigates the live page when the document URL changed from outside the view', () => {
    expect(
      resolveWebsiteUrlSync({
        previous: { documentUrl: A, liveUrl: A },
        current: { documentUrl: B, liveUrl: A },
        requestedUrl: null,
      }),
    ).toEqual({ kind: 'navigate-view', url: B })
  })

  it('lets the newer explicit request win over a live URL that changed at the same time', () => {
    expect(
      resolveWebsiteUrlSync({
        previous: { documentUrl: A, liveUrl: A },
        current: { documentUrl: B, liveUrl: `${A}/next` },
        requestedUrl: null,
      }),
    ).toEqual({ kind: 'navigate-view', url: B })
  })

  it('commits in-page navigation to the document', () => {
    expect(
      resolveWebsiteUrlSync({
        previous: { documentUrl: A, liveUrl: A },
        current: { documentUrl: A, liveUrl: `${A}/next` },
        requestedUrl: null,
      }),
    ).toEqual({ kind: 'commit-document', url: `${A}/next` })
    expect(
      resolveWebsiteUrlSync({
        previous: { documentUrl: A, liveUrl: '' },
        current: { documentUrl: A, liveUrl: `${A}/` },
        requestedUrl: null,
      }),
    ).toEqual({ kind: 'commit-document', url: `${A}/` })
  })

  it('keeps a document change waiting for the page it requested', () => {
    expect(
      resolveWebsiteUrlSync({
        previous: { documentUrl: B, liveUrl: A },
        current: { documentUrl: B, liveUrl: A },
        requestedUrl: null,
      }),
    ).toEqual({ kind: 'none' })
  })

  it('treats the document as the truth on the first observation', () => {
    expect(
      resolveWebsiteUrlSync({
        previous: null,
        current: { documentUrl: B, liveUrl: A },
        requestedUrl: null,
      }),
    ).toEqual({ kind: 'navigate-view', url: B })
  })

  it('does not ask again for a URL this client already requested', () => {
    expect(
      resolveWebsiteUrlSync({
        previous: { documentUrl: A, liveUrl: A },
        current: { documentUrl: B, liveUrl: A },
        requestedUrl: B,
      }),
    ).toEqual({ kind: 'none' })
  })

  it('commits where a requested load ended even when the live URL value did not change', () => {
    // The document was changed to B; the page redirected back to A and reported A again.
    expect(
      resolveWebsiteUrlSync({
        previous: { documentUrl: B, liveUrl: A },
        current: { documentUrl: B, liveUrl: A },
        requestedUrl: B,
        pendingNavigationFinished: true,
      }),
    ).toEqual({ kind: 'commit-document', url: A })
  })

  it('still sends a newer document request before following a finished load', () => {
    expect(
      resolveWebsiteUrlSync({
        previous: { documentUrl: A, liveUrl: A },
        current: { documentUrl: B, liveUrl: `${A}/x` },
        requestedUrl: A,
        pendingNavigationFinished: true,
      }),
    ).toEqual({ kind: 'navigate-view', url: B })
  })
})

describe('live navigation tracking', () => {
  it('reports a requested navigation as finished after it loaded, until it is settled', () => {
    resetLiveNavigationsForTests()
    noteLiveNavigation('node-1', B, 'view', 0)
    expect(readLiveNavigationUrl('node-1', 1)).toBe(B)
    expect(observeLiveNavigationLoad('node-1', false, 1)).toBe(false)
    expect(observeLiveNavigationLoad('node-1', true, 2)).toBe(false)
    expect(observeLiveNavigationLoad('node-1', false, 3)).toBe(true)
    expect(observeLiveNavigationLoad('node-1', false, 4)).toBe(true)
    expect(readLiveNavigationUrl('node-1', 5)).toBe(B)
    settleLiveNavigation('node-1')
    expect(observeLiveNavigationLoad('node-1', false, 6)).toBe(false)
    expect(readLiveNavigationUrl('node-1', 7)).toBeNull()
  })

  it('treats only a recent request for the same address as already sent', () => {
    resetLiveNavigationsForTests()
    noteLiveNavigation('node-1', B, 'view', 0)
    expect(wasLiveNavigationJustRequested('node-1', B, 2_000, 1_000)).toBe(true)
    expect(wasLiveNavigationJustRequested('node-1', A, 2_000, 1_000)).toBe(false)
    expect(wasLiveNavigationJustRequested('node-1', B, 2_000, 2_001)).toBe(false)
    noteLiveNavigation('node-1', B, 'intent', 0)
    expect(wasLiveNavigationJustRequested('node-1', B, 2_000, 1)).toBe(false)
  })

  it('forgets a navigation that never loads', () => {
    resetLiveNavigationsForTests()
    noteLiveNavigation('node-1', B, 'view', 0)
    expect(readLiveNavigationUrl('node-1', 15_001)).toBeNull()
  })
})

describe('one website navigate request loads the live page once', () => {
  const REDIRECT = 'http://127.0.0.1/redirect'

  /** Replays the node view's observations; returns every load it asks the live page for. */
  function replay(steps: { documentUrl: string; liveUrl: string; isLoading: boolean }[]) {
    let previous: { documentUrl: string; liveUrl: string } | null = null
    const actions = steps.map(({ isLoading, ...current }) => {
      const action = stepWebsiteLiveSync('node-1', previous, current, isLoading)
      previous = current
      if (action.kind === 'navigate-view') {
        noteLiveNavigation('node-1', action.url)
      }
      return action
    })
    return actions
  }

  it('when the intent load (a redirect back to the shown page) ends before the document change arrives', () => {
    resetLiveNavigationsForTests()
    const actions = replay([{ documentUrl: B, liveUrl: B, isLoading: false }])
    // The Worker's live-view intent loads the address (websiteWindowApi), noting it.
    noteLiveNavigation('node-1', REDIRECT, 'intent')
    const after = replay([
      { documentUrl: B, liveUrl: B, isLoading: true },
      { documentUrl: B, liveUrl: B, isLoading: false },
      // Only now does the document written by the same request reach this window.
      { documentUrl: REDIRECT, liveUrl: B, isLoading: false },
      { documentUrl: B, liveUrl: B, isLoading: false },
    ])
    expect([...actions, ...after].filter(action => action.kind === 'navigate-view')).toEqual([])
    expect(after[2]).toEqual({ kind: 'commit-document', url: B })
    expect(readLiveNavigationUrl('node-1')).toBeNull()
  })

  it('when the document change arrives first and the intent finds it already requested', () => {
    resetLiveNavigationsForTests()
    replay([{ documentUrl: B, liveUrl: B, isLoading: false }])
    const first = replay([{ documentUrl: REDIRECT, liveUrl: B, isLoading: false }])
    expect(first).toEqual([{ kind: 'navigate-view', url: REDIRECT }])
    expect(wasLiveNavigationJustRequested('node-1', REDIRECT)).toBe(true)
    const rest = replay([
      { documentUrl: REDIRECT, liveUrl: B, isLoading: true },
      { documentUrl: REDIRECT, liveUrl: B, isLoading: false },
    ])
    expect(rest).toEqual([{ kind: 'none' }, { kind: 'commit-document', url: B }])
  })
})
