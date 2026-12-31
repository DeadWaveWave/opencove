import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MouseInputEvent, WebContents } from 'electron'

const owner = vi.hoisted(() => ({ window: null as unknown }))
vi.mock('electron', () => ({ BrowserWindow: { fromWebContents: () => owner.window } }))

import { returnCoveredMouseToApp } from '../../../src/app/main/websiteWindow/websiteWindowCoveredMouse'

/** The window is at 1000,500 of the screen, the page at 100,10 of the window, and 300,40 up to 600,440 of it shows. */
const WINDOW = { x: 1000, y: 500, width: 1000, height: 640 }
const PAGE = { x: 100, y: 10 }
const VISIBLE = { x: 300, y: 40, width: 300, height: 400 }
const STRIP: [number, number] = [200, 200]
const SHOWN: [number, number] = [450, 200]

type Sent = [who: string, type: string, x: number, y: number]

function setup(platform: NodeJS.Platform = 'darwin') {
  const sent: Sent[] = []
  const focused: string[] = []
  const record = (who: string) => ({
    focus: () => focused.push(who),
    sendInputEvent: ({ type, x, y }: MouseInputEvent) => sent.push([who, type, x, y]),
  })
  const contents = Object.assign(new EventEmitter(), record('page'))
  owner.window = {
    isDestroyed: () => false,
    getContentBounds: () => WINDOW,
    webContents: record('app'),
  }
  const stop = returnCoveredMouseToApp({
    runtime: { bounds: VISIBLE },
    contents: contents as unknown as WebContents,
    platform,
  })
  /** What the system does at a place of the window. True when the page gets it. */
  const mouse = (
    type: MouseInputEvent['type'],
    [x, y]: [number, number],
    { button = 'none', frame = { x: 0, y: 0 }, ranOn = 0 } = {},
  ): boolean => {
    const preventDefault = vi.fn()
    contents.emit(
      'before-mouse-event',
      { preventDefault },
      {
        type,
        button,
        x: x - PAGE.x - frame.x,
        y: y - PAGE.y - frame.y,
        globalX: x + WINDOW.x + ranOn,
        globalY: y + WINDOW.y,
      },
    )
    return preventDefault.mock.calls.length === 0
  }
  return { sent, focused, mouse, stop, contents }
}

describe('mouse over a page that the app covers', () => {
  beforeEach(() => {
    owner.window = null
  })

  it('gives a click on the covered strip to the app, with the keyboard', () => {
    const { sent, focused, mouse } = setup()

    expect(mouse('mouseMove', STRIP)).toBe(false)
    expect(mouse('mouseDown', STRIP, { button: 'left' })).toBe(false)
    expect(mouse('mouseUp', STRIP, { button: 'left' })).toBe(false)

    expect(sent).toEqual([
      ['page', 'mouseLeave', 100, 190],
      ['app', 'mouseMove', 200, 200],
      ['app', 'mouseDown', 200, 200],
      ['app', 'mouseUp', 200, 200],
    ])
    expect(focused).toEqual(['app'])
  })

  it('leaves a click on the part that shows to the page', () => {
    const { sent, focused, mouse } = setup()

    expect(mouse('mouseMove', SHOWN)).toBe(true)
    expect(mouse('mouseDown', SHOWN, { button: 'left' })).toBe(true)
    expect(mouse('mouseUp', SHOWN, { button: 'left' })).toBe(true)
    expect([sent, focused]).toEqual([[], []])
  })

  it.each([
    ['left', [299, 200], [300, 200]],
    ['top', [450, 39], [450, 40]],
    ['right', [600, 200], [599, 200]],
    ['bottom', [450, 440], [450, 439]],
  ] as [string, [number, number], [number, number]][])(
    'cuts exactly at the %s edge',
    (_edge, outside, inside) => {
      expect(setup().mouse('mouseMove', outside)).toBe(false)
      expect(setup().mouse('mouseMove', inside)).toBe(true)
    },
  )

  it('goes by the place on the screen when a frame of another site counts from its own corner', () => {
    const { sent, mouse } = setup()
    const frame = { x: 60, y: 90 }

    expect(mouse('mouseDown', STRIP, { button: 'left', frame })).toBe(false)
    expect(sent.at(-1)).toEqual(['app', 'mouseDown', 200, 200])
    expect(setup().mouse('mouseDown', SHOWN, { button: 'left', frame })).toBe(true)
  })

  it('keeps a press on the side where it began', () => {
    const page = setup()
    page.mouse('mouseDown', SHOWN, { button: 'left' })
    expect(page.mouse('mouseMove', STRIP, { button: 'left' })).toBe(true)
    expect(page.mouse('mouseUp', STRIP, { button: 'left' })).toBe(true)
    expect(page.mouse('mouseMove', STRIP)).toBe(false)

    const app = setup()
    app.mouse('mouseDown', STRIP, { button: 'right' })
    expect(app.mouse('mouseMove', SHOWN, { button: 'right' })).toBe(false)
    expect(app.mouse('mouseUp', SHOWN, { button: 'right' })).toBe(false)
    expect(app.mouse('mouseMove', SHOWN)).toBe(true)
    expect(app.sent.at(-1)).toEqual(['app', 'mouseLeave', 450, 200])
  })

  it('keeps a press on its side until the last button is up', () => {
    const { sent, mouse } = setup()
    mouse('mouseDown', SHOWN, { button: 'left' })
    mouse('mouseDown', SHOWN, { button: 'right' })
    mouse('mouseUp', SHOWN, { button: 'right' })

    expect(mouse('mouseMove', STRIP, { button: 'left' })).toBe(true)
    expect(mouse('mouseUp', STRIP, { button: 'left' })).toBe(true)
    expect(sent).toEqual([])
  })

  // Electron takes every name but left, middle and right for the left button.
  it.each(['back', 'forward'])('keeps the %s button from being a left click in the app', button => {
    const { sent, focused, mouse } = setup()
    mouse('mouseMove', STRIP)
    sent.length = 0

    expect(mouse('mouseDown', STRIP, { button })).toBe(false)
    expect(mouse('mouseUp', STRIP, { button })).toBe(false)
    expect([sent, focused]).toEqual([[], []])
  })

  it('forgets a press whose end it never heard', () => {
    const { mouse } = setup()
    mouse('mouseDown', STRIP, { button: 'left' })

    expect(mouse('mouseMove', SHOWN)).toBe(true)
    expect(mouse('mouseDown', SHOWN, { button: 'left' })).toBe(true)

    // Pressed again, it must have been up, also when the pointer did not move in between.
    const moved = setup()
    moved.mouse('mouseDown', STRIP, { button: 'left' })
    expect(moved.mouse('mouseDown', SHOWN, { button: 'left' })).toBe(true)
  })

  // Chromium adds the movement to the last screen position then: 250 points to the left is the sidebar.
  it('leaves the mouse to a page that holds the pointer, wherever the screen position runs', () => {
    const { sent, focused, mouse } = setup()
    mouse('mouseMove', SHOWN)

    expect(mouse('mouseMove', SHOWN, { ranOn: -90 })).toBe(true)
    expect(mouse('mouseMove', SHOWN, { ranOn: -250 })).toBe(true)
    expect(mouse('mouseDown', SHOWN, { button: 'left', ranOn: -250 })).toBe(true)
    expect(mouse('mouseUp', SHOWN, { button: 'left', ranOn: -250 })).toBe(true)
    expect([sent, focused]).toEqual([[], []])

    expect(mouse('mouseMove', STRIP)).toBe(false)
    expect(sent.at(-1)).toEqual(['app', 'mouseMove', 200, 200])
  })

  it('does nothing after its end, or where the system cuts the view itself', () => {
    const ended = setup()
    ended.stop()
    expect(ended.mouse('mouseDown', STRIP, { button: 'left' })).toBe(true)
    expect(ended.contents.listenerCount('before-mouse-event')).toBe(0)

    expect(setup('linux').contents.listenerCount('before-mouse-event')).toBe(0)
    expect(setup('win32').contents.listenerCount('before-mouse-event')).toBe(0)
  })
})
