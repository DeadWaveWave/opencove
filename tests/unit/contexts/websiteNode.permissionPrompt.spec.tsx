import React from 'react'
import type { Session } from 'electron'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyUiLanguage } from '@app/renderer/i18n'
import { enWebsiteNode } from '@app/renderer/i18n/locales/en.websiteNode'
import { zhCNWebsiteNode } from '@app/renderer/i18n/locales/zh-CN.websiteNode'
import { WebsiteNodeBrowserTools } from '@contexts/workspace/presentation/renderer/components/WebsiteNode.browserTools'
import { useWebsiteWindowStore } from '@contexts/workspace/presentation/renderer/store/useWebsiteWindowStore'
import type { WebsiteWindowPermissionPrompt } from '@shared/contracts/dto'

type RequestHandler = NonNullable<Parameters<Session['setPermissionRequestHandler']>[0]>
/** Not for a website window: this one needs `enableDeprecatedPaste`. */
type NeverAsked = 'media' | 'unknown' | 'deprecated-sync-clipboard-read'
type ElectronPermission = Exclude<Parameters<RequestHandler>[1], NeverAsked>
// A new Electron may ask for more. This stops compiling until both languages have words for it.
const WORDS = [enWebsiteNode, zhCNWebsiteNode].map(
  ({ permissions }) =>
    permissions satisfies Record<ElectronPermission | 'camera' | 'microphone', string>,
)

function Tools() {
  const runtime = useWebsiteWindowStore(state => state.runtimeByNodeId['website-1'])
  return (
    <WebsiteNodeBrowserTools
      nodeId="website-1"
      url=""
      currentUrl=""
      title="Page"
      faviconUrl={null}
      sessionMode="shared"
      profileId={null}
      browserMode="native"
      nativeApiAvailable
      findResult={null}
      findRequestId={0}
      downloads={[]}
      permissionPrompts={runtime?.permissionPrompts ?? []}
      onNavigate={vi.fn()}
    />
  )
}

/** Main reports the whole list with every state event. */
function report(permissionPrompts: WebsiteWindowPermissionPrompt[]): void {
  act(() => {
    useWebsiteWindowStore.getState().applyEvent({
      type: 'state',
      nodeId: 'website-1',
      lifecycle: 'active',
      isOccluded: false,
      url: null,
      title: null,
      isLoading: false,
      canGoBack: false,
      canGoForward: false,
      faviconUrl: null,
      permissionPrompts,
    })
  })
}

const prompt = (
  promptId: string,
  permissions: string[],
  canRemember = true,
): WebsiteWindowPermissionPrompt => ({
  promptId,
  origin: 'https://example.test',
  permissions,
  canRemember,
})
const respondPermission = vi.fn().mockResolvedValue(undefined)
const question = () => screen.getByRole('dialog').textContent

beforeEach(() => {
  respondPermission.mockClear()
  vi.stubGlobal('opencoveApi', { browserProfile: { respondPermission } })
})

afterEach(() => {
  void applyUiLanguage('en')
  vi.unstubAllGlobals()
  useWebsiteWindowStore.getState().clearAll()
})

describe('website permission prompt', () => {
  it('shows what main reports, also after the window is mounted again', () => {
    const view = render(<Tools />)
    report([prompt('p1', ['geolocation']), prompt('p2', ['camera'])])
    expect(question()).toContain('https://example.test · Location')
    expect(question()).not.toContain('Camera')

    fireEvent.click(screen.getByRole('button', { name: 'Allow' }))
    expect(respondPermission).toHaveBeenCalledExactlyOnceWith({
      promptId: 'p1',
      decision: 'allow',
      remember: true,
    })

    report([prompt('p2', ['camera'])])
    expect(question()).toContain('Camera')
    report([])
    expect(screen.queryByRole('dialog')).toBeNull()

    view.unmount()
    render(<Tools />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('does not carry the focus of an answered prompt to the next one', () => {
    render(<Tools />)
    report([prompt('p1', ['geolocation']), prompt('p2', ['camera'])])
    screen.getByRole('button', { name: 'Allow' }).focus()
    report([prompt('p2', ['camera'])])
    expect(document.activeElement).toBe(document.body)
  })

  it('offers to remember only where main keeps the answer', () => {
    render(<Tools />)
    report([prompt('p1', ['notifications'], false)])
    expect(screen.queryByRole('checkbox')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }))
    expect(respondPermission).toHaveBeenCalledExactlyOnceWith({
      promptId: 'p1',
      decision: 'allow',
      remember: false,
    })

    report([prompt('p2', ['notifications'])])
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true)
  })

  it('says that content without an address asks', () => {
    render(<Tools />)
    report([{ ...prompt('p1', ['camera'], false), origin: null }])
    expect(question()).toContain('Embedded content without an address · Camera')
    void applyUiLanguage('zh-CN')
    report([{ ...prompt('p2', ['camera'], false), origin: null }])
    expect(question()).toContain('没有网址的嵌入内容 · 摄像头')
  })

  it('names the permission in the words of the language, camera and microphone apart', () => {
    render(<Tools />)
    report([prompt('p1', ['microphone'])])
    expect(question()).toContain('· Microphone')
    report([prompt('p2', ['camera', 'microphone'])])
    expect(question()).toContain('· Camera + Microphone')
    void applyUiLanguage('zh-CN')
    report([prompt('p3', ['camera', 'microphone'])])
    expect(question()).toContain('· 摄像头 + 麦克风')
    report([prompt('p4', ['something-new'])])
    expect(question()).toContain('· 其他权限（something-new）')
    expect(WORDS.every(words => Object.values(words).every(word => word.length > 0))).toBe(true)
  })
})
