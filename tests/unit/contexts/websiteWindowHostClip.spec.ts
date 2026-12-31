import { describe, expect, it, vi } from 'vitest'
import type { View } from 'electron'
import {
  clipWebsiteHostView,
  resolveWebsiteHostBounds,
} from '../../../src/app/main/websiteWindow/websiteWindowHostClip'

const area = (x: number, y: number, width: number, height: number) => ({ x, y, width, height })

describe('clip of a website page', () => {
  it('gives the host a layer on macOS, where only a layer cuts the page', () => {
    const calls: string[] = []
    const host = {
      setBackgroundBlur: vi.fn((radius: number) => calls.push(`blur ${radius}`)),
      setBorderRadius: vi.fn((radius: number) => calls.push(`radius ${radius}`)),
    } as unknown as View

    clipWebsiteHostView(host, 'darwin')
    expect(calls).toEqual(['blur 0', 'radius 1'])

    calls.length = 0
    clipWebsiteHostView(host, 'linux')
    expect(calls).toEqual(['radius 1'])
  })

  it.each([
    ['a page that fits', area(400, 100, 400, 300), area(400, 100, 400, 300)],
    ['a page under the sidebar', area(300, 100, 300, 300), area(100, 100, 500, 300)],
  ])('puts the host exactly on what shows of %s', (_name, visible, page) => {
    expect(resolveWebsiteHostBounds(visible, page, 'darwin')).toEqual(visible)
  })

  // Electron has no clip below 32 points, and on macOS a host without one shows nothing at all.
  it.each([
    ['right end', area(300, 100, 20, 300), area(-180, 100, 500, 300), area(300, 100, 32, 300)],
    ['left end', area(980, 100, 20, 300), area(980, 100, 500, 300), area(968, 100, 32, 300)],
    ['bottom end', area(300, 40, 400, 10), area(300, -250, 400, 300), area(300, 40, 400, 32)],
    ['top end', area(300, 630, 400, 10), area(300, 630, 400, 300), area(300, 608, 400, 32)],
    ['corner', area(300, 40, 20, 10), area(-180, -250, 500, 300), area(300, 40, 32, 32)],
    [
      'whole, when it is tiny',
      area(500, 100, 24, 20),
      area(500, 100, 24, 20),
      area(500, 100, 32, 32),
    ],
  ])('keeps a narrow strip in view: the %s of the page', (_name, visible, page, host) => {
    expect(resolveWebsiteHostBounds(visible, page, 'darwin')).toEqual(host)
    expect(resolveWebsiteHostBounds(visible, page, 'linux')).toEqual(visible)
  })

  it('shows nothing where it cannot cut the page at both sides', () => {
    expect(
      resolveWebsiteHostBounds(area(300, 100, 20, 300), area(100, 100, 500, 300), 'darwin'),
    ).toBe(null)
  })
})
