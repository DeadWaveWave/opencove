import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebsiteNodeBrowserTools } from '@contexts/workspace/presentation/renderer/components/WebsiteNode.browserTools'
import { useWebsiteWindowStore } from '@contexts/workspace/presentation/renderer/store/useWebsiteWindowStore'
import type { WebsiteWindowPermissionPrompt } from '@shared/contracts/dto'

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

const prompt = (promptId: string, permission: string): WebsiteWindowPermissionPrompt => ({
  promptId,
  origin: 'https://example.test',
  permission,
})
const respondPermission = vi.fn().mockResolvedValue(undefined)

beforeEach(() => {
  respondPermission.mockClear()
  vi.stubGlobal('opencoveApi', { browserProfile: { respondPermission } })
})

afterEach(() => {
  vi.unstubAllGlobals()
  useWebsiteWindowStore.getState().clearAll()
})

describe('website permission prompt', () => {
  it('shows what main reports, also after the window is mounted again', () => {
    const view = render(<Tools />)
    report([prompt('p1', 'persistent-storage'), prompt('p2', 'media')])
    expect(screen.getByRole('dialog').textContent).toContain('persistent-storage')
    expect(screen.getByRole('dialog').textContent).not.toContain('media')

    fireEvent.click(screen.getByRole('button', { name: 'Allow' }))
    expect(respondPermission).toHaveBeenCalledExactlyOnceWith({
      promptId: 'p1',
      decision: 'allow',
      remember: true,
    })

    report([prompt('p2', 'media')])
    expect(screen.getByRole('dialog').textContent).toContain('media')
    report([])
    expect(screen.queryByRole('dialog')).toBeNull()

    view.unmount()
    render(<Tools />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('does not carry the focus of an answered prompt to the next one', () => {
    render(<Tools />)
    report([prompt('p1', 'persistent-storage'), prompt('p2', 'media')])
    screen.getByRole('button', { name: 'Allow' }).focus()
    report([prompt('p2', 'media')])
    expect(document.activeElement).toBe(document.body)
  })
})
