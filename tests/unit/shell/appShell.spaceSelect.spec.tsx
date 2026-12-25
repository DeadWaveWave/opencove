import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import {
  DEFAULT_WORKSPACE_MINIMAP_VISIBLE,
  DEFAULT_WORKSPACE_VIEWPORT,
  type WorkspaceState,
} from '../../../src/contexts/workspace/presentation/renderer/types'
import { I18nProvider } from '../../../src/app/renderer/i18n'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import App from '../../../src/app/renderer/shell/AppShell'

// #821 item 1: the shell is where "go to this Space" becomes a request. Search, the command center
// and the sidebar each hand the shell a Space; what the shell does with it is asserted here on the
// real `App`, through the props it gives each of them, so a wiring that drops the call is red. The
// sidebar's mark of the current window is its own state: search and the command center, which only
// wrote the Space before the request existed, leave it where it is.

const parts = vi.hoisted(() => ({
  sidebar: null as Record<string, unknown> | null,
  search: null as Record<string, unknown> | null,
  popups: null as Record<string, unknown> | null,
  canvas: null as Record<string, unknown> | null,
}))

vi.mock('../../../src/app/renderer/shell/components/Sidebar', () => ({
  Sidebar: (props: Record<string, unknown>) => {
    parts.sidebar = props
    return null
  },
}))
vi.mock('../../../src/app/renderer/shell/components/WorkspaceSearchOverlay', () => ({
  WorkspaceSearchOverlay: (props: Record<string, unknown>) => {
    parts.search = props
    return null
  },
}))
vi.mock('../../../src/app/renderer/shell/components/AppShellPopups', () => ({
  AppShellPopups: (props: Record<string, unknown>) => {
    parts.popups = props
    return null
  },
}))
vi.mock('../../../src/contexts/workspace/presentation/renderer/components/WorkspaceCanvas', () => ({
  WorkspaceCanvas: (props: Record<string, unknown>) => {
    parts.canvas = props
    return null
  },
}))
vi.mock('../../../src/app/renderer/shell/hooks/useHydrateAppState', () => ({
  useHydrateAppState: () => ({ isHydrated: true, isPersistReady: true }),
  hydrateRuntimeNode: vi.fn(),
  resolveTerminalHydrationCwd: vi.fn(),
}))

function workspace(id: string): WorkspaceState {
  return {
    id,
    name: `Project ${id}`,
    path: `/tmp/${id}`,
    worktreesRoot: '',
    nodes: [],
    viewport: DEFAULT_WORKSPACE_VIEWPORT,
    isMinimapVisible: DEFAULT_WORKSPACE_MINIMAP_VISIBLE,
    spaces: [
      {
        id: `${id}-space`,
        name: `Space ${id}`,
        directoryPath: `/tmp/${id}`,
        targetMountId: null,
        labelColor: null,
        nodeIds: [],
        rect: { x: 0, y: 0, width: 800, height: 600 },
      },
    ],
    activeSpaceId: null,
    spaceArchiveRecords: [],
  } as unknown as WorkspaceState
}

const call = (part: keyof typeof parts, name: string, ...args: unknown[]) =>
  act(() => {
    const handler = parts[part]?.[name] as ((...values: unknown[]) => void) | undefined
    if (!handler) {
      throw new Error(`${part} has no ${name}`)
    }
    handler(...args)
  })

const activeSpaceOfA = () => useAppStore.getState().workspaces[0].activeSpaceId
const markedNode = () => parts.sidebar?.currentNodeId

describe('the shell turns a chosen Space into a request', () => {
  beforeEach(async () => {
    const stub = (): unknown =>
      new Proxy(
        Object.assign(() => undefined, {
          then: (...args: Parameters<Promise<undefined>['then']>) =>
            Promise.resolve(undefined).then(...args),
          catch: (...args: Parameters<Promise<undefined>['catch']>) =>
            Promise.resolve(undefined).catch(...args),
          finally: (...args: Parameters<Promise<undefined>['finally']>) =>
            Promise.resolve(undefined).finally(...args),
        }),
        {
          get: (target, key) => (key in target ? target[key as never] : stub()),
          apply: () => stub(),
        },
      )
    const known = {
      meta: { isTest: true, platform: 'linux' },
      windowChrome: {
        getFullScreen: async () => ({ isFullScreen: false }),
        onFullScreenChange: () => () => undefined,
        getFocus: async () => ({ isFocused: true }),
        onFocusChange: () => () => undefined,
      },
    } as Record<string, unknown>
    ;(window as unknown as { opencoveApi: unknown }).opencoveApi = new Proxy(known, {
      get: (target, key: string) => (key in target ? target[key] : stub()),
    })
    useAppStore.setState({
      workspaces: [workspace('a'), workspace('b')],
      activeWorkspaceId: 'a',
      agentSettings: DEFAULT_AGENT_SETTINGS,
      focusRequest: { kind: 'node', workspaceId: 'a', nodeId: 'node-1', sequence: 4 },
      currentNodeId: 'node-1',
    })
    await act(async () => {
      render(
        <I18nProvider>
          <App />
        </I18nProvider>,
      )
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    delete (window as unknown as { opencoveApi?: unknown }).opencoveApi
    useAppStore.setState(useAppStore.getInitialState(), true)
  })

  it('search: writes the Space and sends the request for the shown project', () => {
    call('search', 'onSelectSpace', 'a-space')

    expect(activeSpaceOfA()).toBe('a-space')
    expect(useAppStore.getState().focusRequest).toEqual({
      kind: 'space',
      workspaceId: 'a',
      spaceId: 'a-space',
      sequence: 5,
    })
  })

  it('command center: closes settings, writes the Space and sends the request', () => {
    useAppStore.setState({ isSettingsOpen: true })

    call('popups', 'onSelectSpace', 'a-space')

    expect(useAppStore.getState().isSettingsOpen).toBe(false)
    expect(activeSpaceOfA()).toBe('a-space')
    expect(useAppStore.getState().focusRequest).toMatchObject({
      kind: 'space',
      workspaceId: 'a',
      spaceId: 'a-space',
    })
  })

  it('command center: shows and hides the drawer in a narrow window, not the docked sidebar', async () => {
    cleanup()
    vi.spyOn(window, 'matchMedia').mockImplementation(
      query =>
        ({
          matches: query === '(max-width: 720px)',
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }) as unknown as MediaQueryList,
    )
    await act(async () => {
      render(
        <I18nProvider>
          <App />
        </I18nProvider>,
      )
    })
    expect(parts.popups?.isPrimarySidebarCollapsed).toBe(true)

    call('popups', 'onTogglePrimarySidebar')

    expect(parts.popups?.isPrimarySidebarCollapsed).toBe(false)
    expect(useAppStore.getState().agentSettings.isPrimarySidebarCollapsed).toBe(false)
  })

  it('search and command center leave the sidebar mark of the current window alone', () => {
    expect(markedNode()).toBe('node-1')

    call('search', 'onSelectSpace', 'a-space')
    expect(markedNode()).toBe('node-1')

    call('popups', 'onSelectSpace', 'a-space')
    expect(markedNode()).toBe('node-1')
  })

  it('the sidebar Space item still clears the mark, as before', () => {
    call('sidebar', 'onSelectSpace', 'a', 'a-space')

    expect(markedNode()).toBeNull()
    expect(useAppStore.getState().focusRequest).toMatchObject({ kind: 'space', spaceId: 'a-space' })
  })

  it('gives the canvas the request of the shown project only', () => {
    expect(parts.canvas?.focusRequest).toMatchObject({ kind: 'node', nodeId: 'node-1' })

    act(() =>
      useAppStore.getState().setFocusRequest({
        kind: 'space',
        workspaceId: 'b',
        spaceId: 'b-space',
        sequence: 9,
      }),
    )

    expect(parts.canvas?.focusRequest).toBeNull()
  })
})
