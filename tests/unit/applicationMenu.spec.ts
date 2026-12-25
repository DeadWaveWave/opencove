import type { MenuItemConstructorOptions } from 'electron'
import { describe, expect, it } from 'vitest'
import { resolveApplicationMenu } from '../../src/app/main/applicationMenu'

function flatten(items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return items.flatMap(item => [
    item,
    ...(Array.isArray(item.submenu) ? flatten(item.submenu) : []),
  ])
}

describe('application menu', () => {
  it.each(['win32', 'linux'])('gives no key on %s to closing the app window', platform => {
    const items = flatten(resolveApplicationMenu(platform))
    // An empty string is an own accelerator; without one the role brings its default, Ctrl+W.
    expect(items.filter(item => item.role === 'close').map(item => item.accelerator)).toEqual([''])
    // The role for the whole submenu would bring the close item back with its key.
    expect(items.some(item => item.role === 'windowMenu')).toBe(false)
  })

  it('leaves quitting on macOS to the guarded shortcut and page zoom to nobody', () => {
    const items = flatten(resolveApplicationMenu('darwin'))
    expect(items.find(item => item.role === 'quit')?.accelerator).toBe('')
    expect(items.some(item => item.role === 'zoomIn' || item.role === 'viewMenu')).toBe(false)
  })
})
