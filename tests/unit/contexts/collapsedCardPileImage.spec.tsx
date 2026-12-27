import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolvePileMood } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/collapse/card/cardMosaic'
import { useCardPalette } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/collapse/card/cardPalette'
import { usePileImage } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/collapse/card/cardPileImage'

const mood = resolvePileMood({ quiet: false, task: false, failed: false })
let drawn = 0

describe('collapsed card pile bitmap', () => {
  beforeEach(() => {
    const context = { fillRect: vi.fn(), globalAlpha: 1, fillStyle: '' }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      context as unknown as CanvasRenderingContext2D,
    )
    HTMLCanvasElement.prototype.toBlob = function toBlob(callback: BlobCallback) {
      queueMicrotask(() => callback(new Blob(['pile'])))
    }
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:pile-${(drawn += 1)}`)
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('fades in only a bitmap drawn after the card mounted, not one taken from the cache', async () => {
    const palette = renderHook(() => useCardPalette()).result.current
    const source = { seed: 'pile-fade', mood, tone: 'neutral' as const, palette, image: null }

    const first = renderHook(() => usePileImage(source))
    expect(first.result.current).toBeNull()
    await waitFor(() => expect(first.result.current).not.toBeNull())
    expect(first.result.current!.fresh).toBe(true)
    const url = first.result.current!.url

    // The same card again (scrolled back in, a workspace switch): shown at once, no fade.
    first.unmount()
    const again = renderHook(() => usePileImage(source))
    expect(again.result.current).toEqual({ url, fresh: false })
    await act(async () => {})
    expect(again.result.current).toEqual({ url, fresh: false })
  })
})
