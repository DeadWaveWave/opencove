// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyWebsiteLiveViewIntent } from '../../../src/contexts/workspace/presentation/renderer/websiteWindowApi'
import { useWebsiteWindowStore } from '../../../src/contexts/workspace/presentation/renderer/store/useWebsiteWindowStore'
import {
  noteLiveNavigation,
  readLiveNavigationUrl,
  resetLiveNavigationsForTests,
} from '../../../src/contexts/workspace/presentation/renderer/utils/websiteLiveNavigation'

const base = { type: 'website.liveView', revision: 3, nodeId: 'node-123', createdAt: '' } as const

function install() {
  const api = {
    reload: vi.fn().mockResolvedValue(undefined),
    goBack: vi.fn().mockResolvedValue(undefined),
    goForward: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn().mockRejectedValue(new Error('gone')),
    navigate: vi.fn().mockResolvedValue(undefined),
  }
  // The Worker grants each claim (phase received) with a claim id and records each outcome.
  const invoke = vi.fn(async ({ payload }: { payload: { requestId: string; phase?: string } }) =>
    payload.phase === 'received'
      ? { recorded: true, claimId: `c-${payload.requestId}` }
      : { recorded: true },
  )
  window.opencoveApi = { websiteWindow: api, controlSurface: { invoke } } as never
  const sent = () =>
    invoke.mock.calls.map(([request]) => request.payload as Record<string, unknown>)
  /** Every ack carries this window's id; the rest is what the test compares. */
  const withoutClient = (payload: Record<string, unknown>) => {
    const { clientId, ...rest } = payload
    expect(clientId).toEqual(expect.any(String))
    return rest
  }
  const acks = () =>
    sent()
      .filter(payload => payload.phase !== 'received')
      .map(withoutClient)
  const claims = () =>
    sent()
      .filter(payload => payload.phase === 'received')
      .map(withoutClient)
  return { api, invoke, acks, claims, sent }
}

function showLivePage(url: string | null, lifecycle: 'active' | 'warm' | 'cold' = 'active') {
  useWebsiteWindowStore.getState().applyEvent({
    type: 'state',
    nodeId: 'node-123',
    lifecycle,
    isOccluded: false,
    url,
    title: null,
    isLoading: false,
    canGoBack: true,
    canGoForward: true,
    faviconUrl: null,
    permissionPrompts: [],
  })
}

beforeEach(() => {
  resetLiveNavigationsForTests()
  useWebsiteWindowStore.getState().clearAll()
})
afterEach(() => {
  useWebsiteWindowStore.getState().clearAll()
})

describe('applyWebsiteLiveViewIntent', () => {
  it('applies reload, back, forward and stop to a live page and acknowledges each', async () => {
    const { api, acks } = install()
    showLivePage('https://example.com/a')
    for (const action of ['reload', 'back', 'forward', 'stop'] as const) {
      applyWebsiteLiveViewIntent({ ...base, requestId: `r-${action}`, action, url: null })
    }
    await vi.waitFor(() => expect(acks()).toHaveLength(4))
    expect(api.reload).toHaveBeenCalledWith({ nodeId: 'node-123' })
    expect(api.goBack).toHaveBeenCalledWith({ nodeId: 'node-123' })
    expect(api.goForward).toHaveBeenCalledWith({ nodeId: 'node-123' })
    expect(api.stop).toHaveBeenCalledWith({ nodeId: 'node-123' })
    expect(acks()).toEqual(
      expect.arrayContaining([
        { requestId: 'r-reload', applied: true, phase: 'acted', claimId: 'c-r-reload' },
        { requestId: 'r-stop', applied: true, phase: 'acted', claimId: 'c-r-stop', error: 'gone' },
      ]),
    )
  })

  it('claims on receipt and acts only after the claim is granted', async () => {
    const { api, invoke, sent, claims } = install()
    let grant!: (value: unknown) => void
    invoke.mockImplementationOnce(
      () => new Promise(resolve => (grant = resolve)) as ReturnType<typeof invoke>,
    )
    showLivePage('https://example.com/a')
    applyWebsiteLiveViewIntent({ ...base, requestId: 'r-1', action: 'reload', url: null })
    await vi.waitFor(() =>
      expect(claims()).toEqual([{ requestId: 'r-1', applied: true, phase: 'received' }]),
    )
    expect(api.reload).not.toHaveBeenCalled()
    grant({ recorded: true, claimId: 'claim-1' })
    await vi.waitFor(() => expect(sent()).toHaveLength(2))
    expect(api.reload).toHaveBeenCalledTimes(1)
    expect(sent()[1]).toMatchObject({ phase: 'acted', claimId: 'claim-1', applied: true })
    expect(sent()[1].clientId).toBe(sent()[0].clientId)
  })

  it('does not act when the Worker already answered without this window (claim refused)', async () => {
    const { api, invoke, sent } = install()
    invoke.mockResolvedValueOnce({ recorded: false })
    showLivePage('https://example.com/a')
    applyWebsiteLiveViewIntent({ ...base, requestId: 'r-1', action: 'reload', url: null })
    await vi.waitFor(() => expect(sent()).toHaveLength(1))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(api.reload).not.toHaveBeenCalled()
    expect(sent()).toHaveLength(1)
  })

  it('acts and answers in one ack when the Worker does not know the claim phase', async () => {
    const { api, invoke, acks } = install()
    invoke.mockRejectedValueOnce(new Error('Invalid payload for website.liveView.ack'))
    showLivePage('https://example.com/a')
    applyWebsiteLiveViewIntent({ ...base, requestId: 'r-1', action: 'reload', url: null })
    await vi.waitFor(() => expect(acks()).toEqual([{ requestId: 'r-1', applied: true }]))
    expect(api.reload).toHaveBeenCalledTimes(1)
  })

  it('declines without touching anything when this window holds no live page', async () => {
    const { api, acks } = install()
    showLivePage(null, 'cold')
    applyWebsiteLiveViewIntent({ ...base, requestId: 'r-1', action: 'reload', url: null })
    applyWebsiteLiveViewIntent({
      ...base,
      nodeId: 'other',
      requestId: 'r-2',
      action: 'reload',
      url: null,
    })
    await vi.waitFor(() => expect(acks()).toHaveLength(2))
    expect(acks()).toEqual([
      { requestId: 'r-1', applied: false },
      { requestId: 'r-2', applied: false },
    ])
    expect(api.reload).not.toHaveBeenCalled()
  })

  it('loads the address on a live page that shows something else, for each intent', async () => {
    const { api, acks } = install()
    showLivePage('https://example.com/error')
    const event = { ...base, action: 'navigate', url: 'https://example.com/' } as const
    applyWebsiteLiveViewIntent({ ...event, requestId: 'r-1' })
    applyWebsiteLiveViewIntent({ ...event, requestId: 'r-2' })
    await vi.waitFor(() => expect(acks()).toHaveLength(2))
    expect(api.navigate).toHaveBeenCalledTimes(2)
    expect(api.navigate).toHaveBeenCalledWith({ nodeId: 'node-123', url: 'https://example.com/' })
    expect(readLiveNavigationUrl('node-123')).toBe('https://example.com/')
    expect(acks()).toHaveLength(2)
    expect(acks()).toEqual(
      expect.arrayContaining([
        { requestId: 'r-1', applied: true, phase: 'acted', claimId: 'c-r-1' },
        { requestId: 'r-2', applied: true, phase: 'acted', claimId: 'c-r-2' },
      ]),
    )
  })

  it('reloads the address on a live page that already shows it, as Enter in the address bar does', async () => {
    const { api, acks } = install()
    showLivePage('https://example.com/')
    applyWebsiteLiveViewIntent({
      ...base,
      requestId: 'r-1',
      action: 'navigate',
      url: 'https://example.com/',
    })
    await vi.waitFor(() => expect(acks()).toHaveLength(1))
    expect(api.reload).toHaveBeenCalledTimes(1)
    expect(api.navigate).not.toHaveBeenCalled()
    expect(acks()).toEqual([{ requestId: 'r-1', applied: true, phase: 'acted', claimId: 'c-r-1' }])
  })

  it('does not load again what the node view requested a moment ago', async () => {
    const { api, acks } = install()
    showLivePage('https://example.com/a')
    noteLiveNavigation('node-123', 'https://example.com/b')
    applyWebsiteLiveViewIntent({
      ...base,
      requestId: 'r-1',
      action: 'navigate',
      url: 'https://example.com/b',
    })
    await vi.waitFor(() => expect(acks()).toHaveLength(1))
    expect(api.navigate).not.toHaveBeenCalled()
    expect(acks()).toEqual([{ requestId: 'r-1', applied: true, phase: 'acted', claimId: 'c-r-1' }])
  })
})
