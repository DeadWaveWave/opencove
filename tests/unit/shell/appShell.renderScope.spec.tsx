import { appendFileSync } from 'node:fs'
import React from 'react'
import { act, render, screen } from '@testing-library/react'
import type { Node } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import {
  DEFAULT_WORKSPACE_MINIMAP_VISIBLE,
  DEFAULT_WORKSPACE_VIEWPORT,
  type TerminalNodeData,
  type WorkspaceState,
} from '../../../src/contexts/workspace/presentation/renderer/types'
import {
  applyRuntimeObservation,
  commitCanvasDocument,
  setWorkspaceActiveSpace,
  setWorkspaceMinimapVisible,
} from '../../../src/contexts/workspace/presentation/renderer'
import { setWorkspaceViewport } from '../../../src/contexts/workspace/presentation/renderer/store/workspaceDocumentCommands'
import { I18nProvider } from '../../../src/app/renderer/i18n'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import { useAgentAttentionStore } from '../../../src/app/renderer/shell/store/useAgentAttentionStore'
import { useViewportSpaceStore } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/viewportSpace'
import { readCanvasCommitCounts } from '../../../src/contexts/workspace/presentation/renderer/components/shared/windowCommitProbe'
import App from '../../../src/app/renderer/shell/AppShell'

/**
 * Mounts the real `App` on the real app store and counts renders per component for each kind of
 * store write. The goal (#821 item 3): the shell renders only for what it shows, so a canvas
 * document write, or a field the shell does not display, renders none of it.
 *
 * Counted inside each part: the module export is replaced by a component that counts and then
 * calls the original function component, so the original's hooks belong to the counting component.
 * It renders when its parent does and also when a subscription inside the original fires, which a
 * wrapper around it could not see; a leaf of its own (a Space card) is not part of it. The canvas
 * is a stub that counts (its renders are those of `WorkspaceMain`) and keeps its last props, and
 * hydration is stubbed to "ready": both are boundaries this spec does not measure.
 */
const counts = vi.hoisted(() => ({}) as Record<string, number>)

function counted<P extends object>(name: string, Original: React.ComponentType<P>) {
  return function Counted(props: P): React.ReactNode {
    counts[name] = (counts[name] ?? 0) + 1
    return (Original as (props: P) => React.ReactNode)(props)
  }
}

const canvas = vi.hoisted(() => ({ lastProps: null as Record<string, unknown> | null }))

vi.mock('../../../src/app/renderer/shell/components/AppHeader', async importOriginal => {
  const original = await importOriginal<Record<string, React.ComponentType<object>>>()
  return { ...original, AppHeader: counted('AppHeader', original.AppHeader) }
})
vi.mock('../../../src/app/renderer/shell/components/Sidebar', async importOriginal => {
  const original = await importOriginal<Record<string, React.ComponentType<object>>>()
  return { ...original, Sidebar: counted('Sidebar', original.Sidebar) }
})
// The overlays, popups, settings page and search subscribe themselves while they are open, so they
// are counted where they show: the component each renders at all times, which renders whenever
// its parent does.
vi.mock('../../../src/app/renderer/shell/components/ControlCenter', async importOriginal => {
  const original = await importOriginal<Record<string, React.ComponentType<object>>>()
  return { ...original, ControlCenter: counted('Overlays', original.ControlCenter) }
})
vi.mock('../../../src/app/renderer/shell/components/AgentIsland', async importOriginal => {
  const original = await importOriginal<Record<string, React.ComponentType<object>>>()
  return { ...original, AgentIsland: counted('AgentIsland', original.AgentIsland) }
})
vi.mock('../../../src/app/renderer/shell/components/SidebarSpaceMinimap', async importOriginal => {
  const original = await importOriginal<Record<string, React.ComponentType<object>>>()
  return { ...original, SidebarSpaceMinimap: counted('Minimap', original.SidebarSpaceMinimap) }
})
vi.mock('../../../src/app/renderer/shell/components/CommandCenter', async importOriginal => {
  const original = await importOriginal<Record<string, React.ComponentType<object>>>()
  return { ...original, CommandCenter: counted('Popups', original.CommandCenter) }
})
vi.mock('../../../src/app/renderer/shell/shellWallLayer', async importOriginal => {
  const original =
    await importOriginal<typeof import('../../../src/app/renderer/shell/shellWallLayer')>()
  return {
    ...original,
    useCoverShellWall: (covering: boolean) => {
      counts.Settings = (counts.Settings ?? 0) + 1
      original.useCoverShellWall(covering)
    },
  }
})
vi.mock('../../../src/app/renderer/shell/components/WorkspaceSearch', async importOriginal => {
  const original = await importOriginal<Record<string, React.ComponentType<object>>>()
  return { ...original, WorkspaceSearch: counted('Search', original.WorkspaceSearch) }
})
vi.mock('../../../src/contexts/workspace/presentation/renderer/components/WorkspaceCanvas', () => ({
  WorkspaceCanvas: (props: Record<string, unknown>) => {
    counts.WorkspaceMain = (counts.WorkspaceMain ?? 0) + 1
    canvas.lastProps = props
    return null
  },
}))
vi.mock('../../../src/app/renderer/shell/hooks/useHydrateAppState', () => ({
  useHydrateAppState: () => ({ isHydrated: true, isPersistReady: true }),
  hydrateRuntimeNode: vi.fn(),
  resolveTerminalHydrationCwd: vi.fn(),
}))

const SHELL_COMPONENTS = [
  'App',
  'AppHeader',
  'Sidebar',
  'WorkspaceMain',
  'Overlays',
  'Popups',
  'Settings',
  'Search',
  'AgentIsland',
] as const
type ShellCounts = Record<(typeof SHELL_COMPONENTS)[number], number>

function readCounts(): ShellCounts {
  return Object.fromEntries(
    SHELL_COMPONENTS.map(name => [name, name === 'App' ? appCommits() : (counts[name] ?? 0)]),
  ) as ShellCounts
}

function appCommits(): number {
  return readCanvasCommitCounts().App ?? 0
}

function terminalNode(id: string): Node<TerminalNodeData> {
  return {
    id,
    position: { x: 0, y: 0 },
    width: 320,
    height: 220,
    data: {
      sessionId: `${id}-session`,
      title: `${id} title`,
      width: 320,
      height: 220,
      kind: 'terminal',
      status: null,
      startedAt: null,
      endedAt: null,
      exitCode: null,
      lastError: null,
      scrollback: null,
      executionDirectory: null,
      expectedDirectory: null,
      agent: null,
      task: null,
      note: null,
    } as unknown as TerminalNodeData,
  }
}

function agentNode(id: string, status: 'running' | 'standby'): Node<TerminalNodeData> {
  const base = terminalNode(id)
  return {
    ...base,
    data: {
      ...base.data,
      kind: 'agent',
      status,
      startedAt: '2026-03-29T10:00:00.000Z',
      agent: {
        provider: 'codex',
        prompt: 'ship it',
        model: 'gpt-5.2-codex',
        effectiveModel: 'gpt-5.2-codex',
        launchMode: 'new',
        resumeSessionId: null,
        executionDirectory: '/tmp/a',
        expectedDirectory: '/tmp/a',
        directoryMode: 'workspace',
        customDirectory: null,
        shouldCreateDirectory: false,
        taskId: null,
      },
    } as unknown as TerminalNodeData,
  }
}

function workspace(id: string): WorkspaceState {
  return {
    id,
    name: `Project ${id}`,
    path: `/tmp/${id}`,
    worktreesRoot: '',
    nodes: [terminalNode(`${id}-t`), agentNode(`${id}-agent`, 'standby')],
    viewport: DEFAULT_WORKSPACE_VIEWPORT,
    isMinimapVisible: DEFAULT_WORKSPACE_MINIMAP_VISIBLE,
    spaces: [
      {
        id: `${id}-space`,
        name: `Space ${id}`,
        directoryPath: `/tmp/${id}`,
        targetMountId: null,
        labelColor: null,
        nodeIds: [`${id}-t`, `${id}-agent`],
        rect: { x: 0, y: 0, width: 800, height: 600 },
      },
    ],
    activeSpaceId: null,
    spaceArchiveRecords: [],
  } as unknown as WorkspaceState
}

const NOTHING: Partial<ShellCounts> = {}

function report(name: string, delta: Record<string, number>): void {
  // The table of counts per write, appended to the file named by the variable, on request.
  if (process.env.RENDER_SCOPE_TABLE) {
    appendFileSync(process.env.RENDER_SCOPE_TABLE, `${name}: ${JSON.stringify(delta)}\n`)
  }
}

// Settles what the mount starts (resolved stub requests, effects that set state) inside `act`, so
// the counts taken after it measure the write alone.
async function mount(): Promise<{ unmount: () => void }> {
  let view!: ReturnType<typeof render>
  await act(async () => {
    view = render(
      <I18nProvider>
        <App />
      </I18nProvider>,
    )
  })
  for (let turn = 0; turn < 3; turn += 1) {
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })
  }
  return { unmount: view.unmount }
}

// A write the shell does not display: every counted component stays at zero.
const SILENT_WRITES: Array<[string, () => void]> = [
  [
    'a window moved',
    () =>
      commitCanvasDocument('a', document => ({
        ...document,
        nodes: document.nodes.map(node =>
          node.id === 'a-t' ? { ...node, position: { x: 90, y: 40 } } : node,
        ),
      })),
  ],
  [
    'a window title edited',
    () =>
      commitCanvasDocument('a', document => ({
        ...document,
        nodes: document.nodes.map(node =>
          node.id === 'a-t' ? { ...node, data: { ...node.data, title: 'renamed' } } : node,
        ),
      })),
  ],
  [
    'a runtime observation',
    () =>
      applyRuntimeObservation(workspaces => ({
        nextWorkspaces: workspaces.map(candidate =>
          candidate.id === 'a'
            ? {
                ...candidate,
                nodes: candidate.nodes.map(node =>
                  node.id === 'a-t'
                    ? {
                        ...node,
                        data: { ...node.data, terminalGeometry: { cols: 100, rows: 30 } },
                      }
                    : node,
                ),
              }
            : candidate,
        ),
        didChange: true,
        durableDidChange: false,
      })),
  ],
  [
    'a Space write',
    () =>
      commitCanvasDocument('a', document => ({
        ...document,
        spaces: document.spaces.map(space => ({
          ...space,
          rect: { x: 30, y: 30, width: 900, height: 700 },
        })),
      })),
  ],
  ['a viewport commit', () => void setWorkspaceViewport('a', { x: 10, y: 20, zoom: 0.8 })],
  // Shown by the control center, which is closed, and by the canvas, which reads it itself.
  ['the minimap switch toggled', () => void setWorkspaceMinimapVisible('a', false)],
  [
    'an agent window moved',
    () =>
      commitCanvasDocument('a', document => ({
        ...document,
        nodes: document.nodes.map(node =>
          node.id === 'a-agent' ? { ...node, position: { x: 70, y: 70 } } : node,
        ),
      })),
  ],
  [
    'an inactive workspace window moved',
    () =>
      commitCanvasDocument('b', document => ({
        ...document,
        nodes: document.nodes.map(node =>
          node.id === 'b-t' ? { ...node, position: { x: 5, y: 5 } } : node,
        ),
      })),
  ],
  ['isProjectCreatorOpen', () => useAppStore.getState().setIsProjectCreatorOpen(true)],
  ['isRemovingProject with no dialog', () => useAppStore.getState().setIsRemovingProject(true)],
  [
    'managedClaudeCompatibilityNotice',
    () =>
      useAppStore.setState({
        managedClaudeCompatibilityNotice: {
          scope: 1,
          notice: { tone: 'warning', message: 'x', kind: 'compatibility' },
        },
      }),
  ],
  [
    'workerConnectionError',
    () =>
      useAppStore.setState({
        workerConnectionError: { code: 'worker.unavailable', debugMessage: 'x' } as never,
      }),
  ],
]

// A write the user sees: the named components render, and the rest of the shell stays quiet.
const VISIBLE_WRITES: Array<[string, () => void, Array<keyof ShellCounts>]> = [
  [
    'the active workspace is renamed',
    () => useAppStore.getState().setWorkspaceName('a', 'Renamed'),
    ['Sidebar', 'AppHeader'],
  ],
  ['a workspace is added', () => useAppStore.getState().addWorkspace(workspace('c')), ['Sidebar']],
  [
    'the active workspace is switched',
    () => useAppStore.getState().setActiveWorkspaceId('b'),
    ['AppHeader', 'WorkspaceMain'],
  ],
  [
    'a setting changes',
    () => useAppStore.getState().setAgentSettings(prev => ({ ...prev, uiTheme: 'light' })),
    ['App'],
  ],
  [
    'an agent starts working',
    () =>
      applyRuntimeObservation(workspaces => ({
        nextWorkspaces: workspaces.map(candidate =>
          candidate.id === 'a'
            ? {
                ...candidate,
                nodes: candidate.nodes.map(node =>
                  node.id === 'a-agent'
                    ? { ...node, data: { ...node.data, status: 'running' } }
                    : node,
                ),
              }
            : candidate,
        ),
        didChange: true,
        durableDidChange: false,
      })),
    ['Sidebar', 'AgentIsland'],
  ],
]

describe('the app shell renders only for what it shows', () => {
  beforeEach(() => {
    for (const key of Object.keys(counts)) {
      delete counts[key]
    }
    // Any `opencoveApi.x.y(...)` answers with something both awaitable (resolves undefined) and
    // callable (a no-op unsubscribe), so subscriptions and requests both have a target.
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
    const api = new Proxy(known, {
      get: (target, key: string) => (key in target ? target[key] : stub()),
    })
    ;(window as unknown as { opencoveApi: unknown }).opencoveApi = api
    useViewportSpaceStore.setState({ spaceIdByWorkspace: {} })
    useAppStore.setState({
      workspaces: [workspace('a'), workspace('b')],
      activeWorkspaceId: 'a',
      agentSettings: DEFAULT_AGENT_SETTINGS,
      workerConnectionError: null,
      managedClaudeCompatibilityNotice: null,
      isRemovingProject: false,
      isProjectCreatorOpen: false,
    })
  })

  afterEach(() => {
    delete (window as unknown as { opencoveApi?: unknown }).opencoveApi
  })

  it('has mounted the shell with both workspaces and the canvas (positive control)', async () => {
    const view = await mount()
    expect(counts.Sidebar).toBeGreaterThan(0)
    expect(counts.AppHeader).toBeGreaterThan(0)
    expect(counts.WorkspaceMain).toBeGreaterThan(0)
    expect(appCommits()).toBeGreaterThan(0)
    view.unmount()
  })

  it.each(SILENT_WRITES)('%s renders no part of the shell', async (_name, write) => {
    const view = await mount()
    const before = readCounts()
    act(() => {
      write()
    })
    const after = readCounts()
    const delta = Object.fromEntries(
      SHELL_COMPONENTS.map(name => [name, after[name] - before[name]]),
    )
    report(_name, delta)
    expect(delta).toEqual({ ...Object.fromEntries(SHELL_COMPONENTS.map(n => [n, 0])), ...NOTHING })
    view.unmount()
  })

  // The Space card draws the windows, so a moved window is shown there, by the card alone.
  it('redraws the Space card minimap for a moved window, and nothing else of the sidebar', async () => {
    const view = await mount()
    expect(counts.Minimap).toBeGreaterThan(0)
    const before = { ...counts }
    const appBefore = appCommits()
    act(() => {
      commitCanvasDocument('a', document => ({
        ...document,
        nodes: document.nodes.map(node =>
          node.id === 'a-agent' ? { ...node, position: { x: 200, y: 150 } } : node,
        ),
      }))
    })
    expect(counts.Minimap - before.Minimap).toBeGreaterThan(0)
    expect(counts.Sidebar).toBe(before.Sidebar)
    expect(appCommits()).toBe(appBefore)

    // A write that moves no window leaves the card alone: the minimap is compared by value.
    const minimapBefore = counts.Minimap
    act(() => void setWorkspaceViewport('a', { x: 10, y: 20, zoom: 0.8 }))
    expect(counts.Minimap).toBe(minimapBefore)
    view.unmount()
  })

  it('an unanswered agent card renders the sidebar rows and the header activity', async () => {
    const view = await mount()
    const before = readCounts()
    act(() => {
      useAgentAttentionStore.getState().setNotifications([
        {
          kind: 'agent-standby',
          id: 'n1',
          sessionId: 'a-agent-session',
          workspaceId: 'a',
          workspaceName: 'Project a',
          workspacePath: '/tmp/a',
          nodeId: 'a-agent',
          title: 'agent',
          taskId: null,
          taskTitle: null,
          spaceId: null,
          spaceName: null,
          spaceDirectoryPath: null,
          executionDirectory: '/tmp/a',
          gitContext: null,
          pullRequest: null,
          createdAt: 100,
        },
      ])
    })
    const after = readCounts()
    expect(after.Sidebar - before.Sidebar).toBeGreaterThan(0)
    expect(after.AppHeader - before.AppHeader).toBeGreaterThan(0)
    expect(screen.getByTestId('app-header-agent-activity')).toHaveAttribute('data-tone', 'waiting')
    expect(screen.getByTestId('workspace-project-attention-a')).toHaveTextContent('1')
    act(() => useAgentAttentionStore.getState().setNotifications([]))
    view.unmount()
  })

  it('shows what the shell shows of the documents: title, viewport Space, canvas target', async () => {
    useViewportSpaceStore.setState({ spaceIdByWorkspace: { a: 'a-space', b: 'b-space' } })
    const view = await mount()
    expect(document.title).toBe('Project a — OpenCove')
    expect(screen.getByTestId('app-header-active-space')).toHaveTextContent('Space a')
    expect(canvas.lastProps).toMatchObject({
      workspaceId: 'a',
      workspacePath: '/tmp/a',
      worktreesRoot: '',
      activeSpaceId: null,
    })

    act(() => {
      useAppStore.getState().setWorkspaceName('a', 'Renamed')
    })
    expect(document.title).toBe('Renamed — OpenCove')

    act(() => {
      useAppStore.getState().setWorkspaceWorktreesRoot('a', '/tmp/a/worktrees')
      useAppStore.getState().setWorkspaceEnvironmentVariables('a', { KEY: 'value' })
      setWorkspaceActiveSpace('a', 'a-space')
    })
    expect(canvas.lastProps).toMatchObject({
      worktreesRoot: '/tmp/a/worktrees',
      environmentVariables: { KEY: 'value' },
      activeSpaceId: 'a-space',
    })

    act(() => {
      useAppStore.setState({
        workspaces: useAppStore.getState().workspaces.map(item =>
          item.id === 'a'
            ? {
                ...item,
                spaces: [...item.spaces, { ...item.spaces[0], id: 'a-two', name: 'Space two' }],
              }
            : item,
        ),
      })
      useViewportSpaceStore.getState().report('a', 'a-two')
    })
    expect(screen.getByTestId('app-header-active-space')).toHaveTextContent('Space two')

    act(() => {
      useAppStore.getState().setActiveWorkspaceId('b')
    })
    expect(document.title).toBe('Project b — OpenCove')
    expect(screen.getByTestId('app-header-active-space')).toHaveTextContent('Space b')
    expect(canvas.lastProps).toMatchObject({ workspaceId: 'b', workspacePath: '/tmp/b' })

    act(() => {
      useAppStore.setState({
        workspaces: useAppStore
          .getState()
          .workspaces.map(item =>
            item.id === 'b'
              ? { ...item, spaces: item.spaces.map(space => ({ ...space, name: 'Space b2' })) }
              : item,
          ),
      })
    })
    expect(screen.getByTestId('app-header-active-space')).toHaveTextContent('Space b2')
    view.unmount()

    // Nothing follows the store once the shell is gone.
    act(() => {
      useAppStore.getState().setWorkspaceName('b', 'After unmount')
    })
    expect(document.title).toBe('Project b — OpenCove')
  })

  it.each(VISIBLE_WRITES)('%s renders what shows it', async (_name, write, shown) => {
    const view = await mount()
    const before = readCounts()
    act(() => {
      write()
    })
    const after = readCounts()
    const delta = Object.fromEntries(
      SHELL_COMPONENTS.map(name => [name, after[name] - before[name]]),
    )
    report(_name, delta)
    for (const name of shown) {
      expect(delta[name], `${name} renders for: ${_name}`).toBeGreaterThan(0)
    }
    view.unmount()
  })
})
