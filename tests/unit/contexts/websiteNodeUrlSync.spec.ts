import { describe, expect, it } from 'vitest'
import { resolveWebsiteUrlSync } from '@contexts/workspace/presentation/renderer/components/WebsiteNode.urlSync'
import {
  noteLiveNavigation,
  observeLiveNavigationLoad,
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
  it('reports a requested navigation as finished once, after it loaded', () => {
    resetLiveNavigationsForTests()
    noteLiveNavigation('node-1', B, 'view', 0)
    expect(readLiveNavigationUrl('node-1', 1)).toBe(B)
    expect(observeLiveNavigationLoad('node-1', false, 1)).toBe(false)
    expect(observeLiveNavigationLoad('node-1', true, 2)).toBe(false)
    expect(observeLiveNavigationLoad('node-1', false, 3)).toBe(true)
    expect(observeLiveNavigationLoad('node-1', false, 4)).toBe(false)
    expect(readLiveNavigationUrl('node-1', 5)).toBeNull()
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
