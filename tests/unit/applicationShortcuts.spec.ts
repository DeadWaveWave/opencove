import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', async () => (await import('./applicationShortcuts.helpers')).electronMock())
import { app, type WebContents } from 'electron'
import { registerApplicationShortcuts } from '../../src/app/main/applicationShortcuts'
import { createFixture, mocks } from './applicationShortcuts.helpers'

const fixture = () => createFixture(registerApplicationShortcuts)
/** Contents created after the host, such as a website page or DevTools. */
const createChild = (): EventEmitter => {
  const child = Object.assign(new EventEmitter(), { isDestroyed: () => false })
  app.emit('web-contents-created', {}, child as unknown as WebContents)
  return child
}
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})
describe('application shortcut boundary', () => {
  it('disposes captured contents after the native window getter is destroyed', () => {
    const f = fixture()
    Object.defineProperty(f.window, 'webContents', {
      get() {
        throw new Error('Object has been destroyed')
      },
    })
    expect(() => f.dispose()).not.toThrow()
    expect(f.contents.listenerCount('before-input-event')).toBe(0)
    expect(f.contents.listenerCount('render-process-gone')).toBe(0)
  })
  it('prevents native defaults even without a renderer listener', () => {
    const f = fixture()
    expect(f.key('keyDown', 'w')).toHaveBeenCalledOnce()
    expect(f.contents.send).toHaveBeenCalledExactlyOnceWith('app:shortcut', {
      type: 'close-node',
      target: { kind: 'canvas-focus' },
    })
    expect(mocks.quit).not.toHaveBeenCalled()
    f.dispose()
  })
  it('does not emit quit cancellation for ordinary key input', () => {
    const f = fixture()
    f.key('keyDown', 'x')
    expect(f.contents.send).not.toHaveBeenCalledWith('app:shortcut', { type: 'quit-cancelled' })
    f.dispose()
  })
  it('names the website window whose page had the keyboard', () => {
    const f = fixture()
    const [page, otherPage] = [createChild(), createChild()]
    f.websiteNodeIds.set(page, 'website-a').set(otherPage, 'website-b')
    expect(f.key('keyDown', 'w', page)).toHaveBeenCalledOnce()
    expect(f.contents.send).toHaveBeenCalledExactlyOnceWith('app:shortcut', {
      type: 'close-node',
      target: { kind: 'node', nodeId: 'website-a' },
    })
    f.dispose()
  })
  it('consumes the key of contents without a window of their own and closes nothing', () => {
    const f = fixture()
    expect(f.key('keyDown', 'w', createChild())).toHaveBeenCalledOnce()
    expect(f.contents.send).not.toHaveBeenCalled()
    f.dispose()
  })
  it('routes native child contents to the owner, ignoring unrelated contents', () => {
    const f = fixture()
    const child = createChild()
    expect(child.listenerCount('before-input-event')).toBe(1)
    mocks.owner.mockReturnValue(null)
    expect(f.key('keyDown', 'w')).not.toHaveBeenCalled()
    f.dispose()
    expect(child.listenerCount('before-input-event')).toBe(0)
  })
})
