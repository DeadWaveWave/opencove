import { BrowserWindow } from 'electron'
import type { MouseInputEvent, WebContents } from 'electron'
import { heldModifierKeys, hearModifierKeys } from './websiteWindowModifierKeys'
import type { WebsiteWindowRuntime } from './websiteWindowRuntime'

type Side = 'app' | 'page'

/** What `sendInputEvent` knows. It makes a press of any other button, such as back, a left click. */
const BUTTONS = ['left', 'middle', 'right'] as const

/**
 * Gives the mouse back to the app where the canvas edge cuts a page off. The clip of the host is
 * only for the eye: on macOS the native view of the page keeps its whole size, so it also gets the
 * clicks on the part of the sidebar or header that it lies under (#985). Linux and Windows cut the
 * view itself.
 *
 * A press belongs to the side where it began until every button is up, so that text can be selected
 * out of a page and a sidebar row dragged across it. The wheel stays with the page: Electron does
 * not tell how far it turned.
 */
export function returnCoveredMouseToApp({
  runtime,
  contents,
  platform = process.platform,
}: {
  runtime: Pick<WebsiteWindowRuntime, 'bounds'>
  contents: WebContents
  platform?: NodeJS.Platform
}): () => void {
  if (platform !== 'darwin') {
    return () => undefined
  }

  const heldButtons = new Set<string | undefined>()
  let pressBeganIn: Side = 'page'
  let pointerIn: Side = 'page'
  let last: MouseInputEvent | null = null
  let isPointerHeld = false

  const onMouse = (event: Electron.Event, mouse: MouseInputEvent) => {
    const window = BrowserWindow.fromWebContents(contents)
    const visible = runtime.bounds
    if (mouse.type === 'mouseLeave' || !window || window.isDestroyed() || !visible) {
      return
    }

    // While a page holds the pointer (pointer lock) it stands still, and the position on the screen
    // runs on by each movement. It is over the page then, wherever that position is.
    const standsStill = last?.x === mouse.x && last.y === mouse.y
    const ranOn = last?.globalX !== mouse.globalX || last?.globalY !== mouse.globalY
    isPointerHeld = standsStill && (isPointerHeld || ranOn)
    last = mouse

    // A frame of another site counts `x` and `y` from its own corner. Only the screen is common.
    const content = window.getContentBounds()
    const at = {
      x: (mouse.globalX ?? 0) - content.x,
      y: (mouse.globalY ?? 0) - content.y,
    }
    const isVisible =
      at.x >= visible.x &&
      at.y >= visible.y &&
      at.x < visible.x + visible.width &&
      at.y < visible.y + visible.height
    const place: Side = isVisible || isPointerHeld ? 'page' : 'app'

    // Electron also says `none`, `back` and `forward` here, which its types leave out.
    const button: string | undefined = mouse.button
    const isDown = mouse.type === 'mouseDown'
    // The view of a page that was hidden during a press does not hear that the button is up.
    if (isDown ? heldButtons.has(button) : mouse.type === 'mouseMove' && button === 'none') {
      heldButtons.clear()
    }
    if (isDown) {
      pressBeganIn = heldButtons.size > 0 ? pressBeganIn : place
      heldButtons.add(button)
    }
    const target = heldButtons.size > 0 ? pressBeganIn : place
    if (mouse.type === 'mouseUp') {
      heldButtons.delete(button)
    }

    const app = window.webContents
    if (target !== pointerIn) {
      pointerIn = target
      if (target === 'app') {
        contents.sendInputEvent({ type: 'mouseLeave', x: mouse.x, y: mouse.y })
      } else {
        app.sendInputEvent({ type: 'mouseLeave', ...at })
      }
    }
    if (target === 'page') {
      return
    }

    event.preventDefault()
    if (mouse.type !== 'mouseMove' && !BUTTONS.some(each => each === button)) {
      return
    }
    if (isDown) {
      app.focus()
    }
    // A click with Control is a right click on macOS, and a drag is a move with a button down.
    const modifiers = [
      ...heldModifierKeys(window),
      ...BUTTONS.filter(each => heldButtons.has(each)).map(each => `${each}buttondown` as const),
    ]
    app.sendInputEvent({ ...mouse, ...at, modifiers })
  }

  const stopHearingKeys = hearModifierKeys(contents)
  contents.on('before-mouse-event', onMouse)
  return () => {
    stopHearingKeys()
    contents.removeListener('before-mouse-event', onMouse)
  }
}
