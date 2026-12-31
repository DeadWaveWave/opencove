import { describe, expect, it, vi } from 'vitest'
import {
  configureWebsiteSessionPermissions,
  configureWebsiteViewAppearance,
} from '../../../src/app/main/websiteWindow/websiteWindowView'

describe('websiteWindowView', () => {
  it('configures the native website view with rounded corners', () => {
    const setBackgroundColor = vi.fn()
    const setBorderRadius = vi.fn()

    configureWebsiteViewAppearance({
      setBackgroundColor,
      setBorderRadius,
    } as unknown as Parameters<typeof configureWebsiteViewAppearance>[0])

    expect(setBackgroundColor).toHaveBeenCalledWith('#00000000')
    expect(setBorderRadius).toHaveBeenCalledWith(13)
  })

  it('routes session permission and download hooks through manager callbacks once per session', () => {
    const setPermissionCheckHandler = vi.fn()
    const setPermissionRequestHandler = vi.fn()
    const on = vi.fn()
    const session = { setPermissionCheckHandler, setPermissionRequestHandler, on }
    const page = { url: 'https://example.test/page', origin: 'https://example.test', parent: null }
    const contents = { mainFrame: { ...page, framesInSubtree: [page] } }
    const onPermissionCheck = vi.fn(() => true)
    const onPermissionRequest = vi.fn()
    const onDownload = vi.fn()
    const configuredSessions = new WeakSet()
    const scope = { sessionMode: 'shared', profileId: null } as const

    configureWebsiteSessionPermissions({
      configuredSessions,
      session: session as Parameters<typeof configureWebsiteSessionPermissions>[0]['session'],
      scope,
      onPermissionCheck,
      onPermissionRequest,
      onDownload,
    })
    configureWebsiteSessionPermissions({
      configuredSessions,
      session: session as Parameters<typeof configureWebsiteSessionPermissions>[0]['session'],
      scope,
    })

    expect(setPermissionCheckHandler).toHaveBeenCalledTimes(1)
    expect(setPermissionRequestHandler).toHaveBeenCalledTimes(1)
    expect(on).toHaveBeenCalledTimes(1)
    expect(
      setPermissionCheckHandler.mock.calls[0][0](contents, 'media', 'https://example.test', {
        mediaType: 'video',
      }),
    ).toBe(true)
    expect(onPermissionCheck).toHaveBeenCalledWith({
      contents,
      scope,
      permission: 'media',
      mediaType: 'video',
      requestingOrigin: 'https://example.test',
    })

    const permissionCallback = vi.fn()
    setPermissionRequestHandler.mock.calls[0][0](contents, 'media', permissionCallback, {
      requestingUrl: page.url,
      isMainFrame: true,
      mediaTypes: ['audio'],
    })
    expect(onPermissionRequest).toHaveBeenCalledWith({
      contents,
      scope,
      permission: 'media',
      mediaTypes: ['audio'],
      requestingOrigin: 'https://example.test',
      requestingUrl: 'https://example.test/page',
      callback: permissionCallback,
    })

    const item = { getURL: () => 'https://example.test/file.zip' }
    on.mock.calls[0][1](null, item, contents)
    expect(onDownload).toHaveBeenCalledWith(contents, item)
  })

  it.each<[string, { url: string; permission?: string; inMainFrame?: boolean }, string]>([
    ['the page itself', { url: 'https://a.test/', inMainFrame: true }, 'https://a.test'],
    ['a sandboxed frame with the address of the page', { url: 'https://a.test/' }, 'null'],
    ['a frame that has no address yet', { url: '' }, 'https://ad.test'],
    ['one of two frames that share an address', { url: 'about:blank' }, ''],
    ['a frame that is gone', { url: 'https://gone.test/' }, ''],
    // The one request that Electron also makes for a frame that is gone. It names the origin then.
    [
      'a frame that is gone, for another app',
      { url: 'https://gone.test/', permission: 'openExternal' },
      'https://gone.test/',
    ],
    ['a sandboxed frame that is gone', { url: '', permission: 'openExternal' }, ''],
  ])(
    'takes the origin of %s from the frame, not from an address',
    (_name, { url, permission = 'notifications', inMainFrame = false }, origin) => {
      const setPermissionRequestHandler = vi.fn()
      const onPermissionRequest = vi.fn()
      const mainFrame = { url: 'https://a.test/', origin: 'https://a.test', parent: null }
      const frames = [
        { url: 'https://a.test/', origin: 'null' },
        { url: '', origin: 'https://ad.test' },
        { url: 'about:blank', origin: 'https://a.test' },
        { url: 'about:blank', origin: 'https://ad.test' },
      ].map(frame => ({ ...frame, parent: mainFrame }))
      configureWebsiteSessionPermissions({
        configuredSessions: new WeakSet(),
        session: {
          setPermissionCheckHandler: vi.fn(),
          setPermissionRequestHandler,
          on: vi.fn(),
        } as unknown as Parameters<typeof configureWebsiteSessionPermissions>[0]['session'],
        scope: { sessionMode: 'shared', profileId: null },
        onPermissionRequest,
      })
      setPermissionRequestHandler.mock.calls[0][0](
        { mainFrame: { ...mainFrame, framesInSubtree: [mainFrame, ...frames] } },
        permission,
        vi.fn(),
        { requestingUrl: url, isMainFrame: inMainFrame },
      )
      expect(onPermissionRequest).toHaveBeenCalledWith(
        expect.objectContaining({ requestingOrigin: origin, requestingUrl: url }),
      )
    },
  )
})
