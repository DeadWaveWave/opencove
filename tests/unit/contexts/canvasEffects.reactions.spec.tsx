import React, { StrictMode, type ReactNode } from 'react'
import { act, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import {
  CanvasStoreProvider,
  useCanvasSelectionCommands,
  useCanvasUiCommands,
  useReadCanvasSelection,
  useReadCanvasUi,
} from '../../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext'
import { commitCanvasDocument } from '../../../src/contexts/workspace/presentation/renderer/store/workspaceDocumentCommands'
import type { WorkspaceSpaceState } from '../../../src/contexts/workspace/presentation/renderer/types'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import type { CanvasFocusRequest } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/types'
import { createRowNodes } from '../../support/canvasSelectionFixtures'
import {
  CanvasCommandsProvider,
  createCanvasCommandsStub,
} from '../../support/canvasCommandsHarness'
import { seedWorkspaceCanvasStore } from '../../support/workspaceCanvasStoreHarness'

// What this spec isolates is the document reactions of `CanvasEffects` (S9 of #647): the heavy
// bindings are recorders, so the order they are called in is observable and the camera is not.
const calls = vi.hoisted(() => ({
  order: [] as string[],
  focusNode: vi.fn(),
  abort: vi.fn(),
  testSync: vi.fn(),
  navigation: [] as Array<{ focusTargetExists: boolean }>,
}))
const flow = vi.hoisted(() => ({ initialized: false }))

function recorder(name: string) {
  return () => {
    calls.order.push(name)
  }
}

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useCreationActivation',
  () => ({
    useWorkspaceCanvasCreationActivation: recorder('creationActivation'),
  }),
)
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useCanvasViewportCommit',
  () => ({
    useCanvasViewportCommit: recorder('commitPoint'),
  }),
)
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useViewportNavigation',
  () => ({
    useWorkspaceCanvasViewportNavigation: (params: { focusTargetExists: boolean }) => {
      calls.order.push('navigation')
      calls.navigation.push(params)
    },
  }),
)
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useDeleteSelectionKey',
  () => ({
    useDeleteSelectionKey: recorder('deleteKey'),
  }),
)
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useFocusTargetZoomPreview',
  () => ({
    useFocusTargetZoomPreview: recorder('preview'),
  }),
)
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useCanvasShortcutActions',
  () => ({
    useWorkspaceCanvasShortcutActions: recorder('shortcuts'),
  }),
)
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/usePtyTaskCompletion',
  () => ({
    useWorkspaceCanvasPtyTaskCompletion: recorder('ptyCompletion'),
  }),
)

vi.mock('@xyflow/react', async importOriginal => {
  const actual = await importOriginal<typeof import('@xyflow/react')>()
  const instances = new Map<boolean, object>()
  return {
    ...actual,
    useReactFlow: () => {
      const key = flow.initialized
      if (!instances.has(key)) {
        instances.set(key, {
          viewportInitialized: key,
          getNode: () => null,
          getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
          setViewport: () => undefined,
          setCenter: () => undefined,
        })
      }
      return instances.get(key)
    },
  }
})

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/helpers',
  async importOriginal => {
    const actual =
      await importOriginal<
        typeof import('../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/helpers')
      >()
    return { ...actual, focusNodeInViewport: calls.focusNode }
  },
)

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/testHarness',
  async importOriginal => {
    const actual = await importOriginal<object>()
    return { ...actual, syncWorkspaceCanvasTestStateInTestWindow: calls.testSync }
  },
)

import { CanvasEffects } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/CanvasEffects'

const A = 'ws-a'
const B = 'ws-b'

let probe: {
  selection: ReturnType<typeof useCanvasSelectionCommands>
  readSelection: ReturnType<typeof useReadCanvasSelection>
  ui: ReturnType<typeof useCanvasUiCommands>
  readUi: ReturnType<typeof useReadCanvasUi>
}

function Probe(): null {
  probe = {
    selection: useCanvasSelectionCommands(),
    readSelection: useReadCanvasSelection(),
    ui: useCanvasUiCommands(),
    readUi: useReadCanvasUi(),
  }
  return null
}

const closeSpaceExplorer = vi.fn()
const commandsStub = createCanvasCommandsStub()

interface EffectsOptions {
  openExplorerSpaceId?: string | null
  focusNodeId?: string | null
  focusSpaceId?: string | null
}

function effects(workspaceId: string, options: EffectsOptions = {}): ReactNode {
  const { openExplorerSpaceId = null, focusNodeId = null, focusSpaceId = null } = options
  const focusRequest: CanvasFocusRequest | null = focusNodeId
    ? { kind: 'node', nodeId: focusNodeId, sequence: 0, focusInput: false }
    : focusSpaceId
      ? { kind: 'space', spaceId: focusSpaceId, sequence: 0 }
      : null
  return (
    <CanvasStoreProvider workspaceId={workspaceId}>
      <Probe />
      <CanvasCommandsProvider commands={commandsStub}>
        <CanvasEffects
          workspaceId={workspaceId}
          workspacePath="/tmp/repo"
          canvasRef={{ current: null }}
          shortcutsEnabled={true}
          activeSpaceId={null}
          agentSettings={DEFAULT_AGENT_SETTINGS}
          terminalDisplayMetrics={{ fontSize: 13 }}
          focusNodeTargetZoom={1}
          isFocusNodeTargetZoomPreviewing={false}
          focusRequest={focusRequest}
          expandNode={() => undefined}
          focusSpaceInViewport={() => false}
          focusAllInViewport={() => undefined}
          requestNodeClose={async () => undefined}
          requestNodeDelete={() => undefined}
          listAgentSessions={async () => []}
          abortDragIfGrabbedWindowGone={calls.abort}
          openExplorerSpaceId={openExplorerSpaceId}
          closeSpaceExplorer={closeSpaceExplorer}
        />
      </CanvasCommandsProvider>
    </CanvasStoreProvider>
  )
}

function space(id: string, nodeIds: string[], withRect: boolean): WorkspaceSpaceState {
  return {
    id,
    name: id,
    directoryPath: '/tmp/repo',
    targetMountId: null,
    labelColor: null,
    nodeIds,
    rect: withRect ? { x: 0, y: 0, width: 600, height: 400 } : null,
  }
}

afterEach(() => {
  calls.order.length = 0
  calls.navigation.length = 0
  calls.focusNode.mockReset()
  calls.abort.mockReset()
  calls.testSync.mockReset()
  closeSpaceExplorer.mockReset()
  flow.initialized = false
})

const ids = (nodes: ReadonlyArray<{ id: string }>) => nodes.map(node => node.id)
const lastNavigation = () => calls.navigation.at(-1)!

// Every reaction moved from Inner's hooks into this component keeps its row, and each row runs
// plain and under StrictMode, whose development replay re-runs every effect: a moved reaction
// must be idempotent (no double write, no second focus).
describe.each([
  ['plain', false],
  ['StrictMode', true],
])('CanvasEffects (%s)', (_label, strict) => {
  const wrap = (node: ReactNode): ReactNode => (strict ? <StrictMode>{node}</StrictMode> : node)
  const mount = (workspaceId: string, options?: EffectsOptions) => {
    const view = render(wrap(effects(workspaceId, options)))
    return {
      ...view,
      show: (nextWorkspaceId: string, nextOptions?: EffectsOptions) =>
        view.rerender(wrap(effects(nextWorkspaceId, nextOptions))),
    }
  }

  // The commit point subscribes before the entry places the camera (S8 of #647): layout setups run
  // in call order, so the order of the calls is the order of the setups.
  it('calls the lifecycle bindings in the order the camera needs', () => {
    seedWorkspaceCanvasStore({ workspaceId: A, nodes: createRowNodes(['n1']) })

    mount(A)

    expect(calls.order.slice(0, 5)).toEqual([
      'creationActivation',
      'commitPoint',
      'navigation',
      'deleteKey',
      'preview',
    ])
    // The shortcuts come after the camera's five, from the commands in context (S9 PR 5).
    expect(calls.order[5]).toBe('shortcuts')
    expect(calls.order).toContain('ptyCompletion')
  })

  it('gives a Space without a rect the rect of its windows, in one write', () => {
    seedWorkspaceCanvasStore({
      workspaceId: A,
      nodes: createRowNodes(['n1']),
      spaces: [space('s1', ['n1'], false)],
    })
    const writes = vi.fn()
    const stop = useAppStore.subscribe(writes)

    mount(A)

    stop()
    expect(useAppStore.getState().workspaces[0]!.spaces[0]!.rect).not.toBeNull()
    expect(writes).toHaveBeenCalledTimes(1)
  })

  it('cancels the rename of a Space that leaves the document', () => {
    seedWorkspaceCanvasStore({ workspaceId: A, spaces: [space('s1', [], true)] })
    mount(A)
    act(() => probe.ui.startSpaceRename('s1', 'draft'))
    expect(probe.readUi().spaceRename).not.toBeNull()

    act(() => {
      commitCanvasDocument(A, document => ({ ...document, spaces: [] }))
    })

    expect(probe.readUi().spaceRename).toBeNull()
  })

  it('keeps a rename of a Space the document still has', () => {
    seedWorkspaceCanvasStore({ workspaceId: A, spaces: [space('s1', [], true)] })
    mount(A)
    act(() => probe.ui.startSpaceRename('s1', 'draft'))

    act(() => {
      commitCanvasDocument(A, document => ({ ...document, nodes: createRowNodes(['n9']) }))
    })

    expect(probe.readUi().spaceRename).not.toBeNull()
  })

  it('retains in the selection only the windows and Spaces the document still has', () => {
    seedWorkspaceCanvasStore({
      workspaceId: A,
      nodes: createRowNodes(['n1', 'n2']),
      spaces: [space('s1', [], true)],
    })
    mount(A)
    act(() => probe.selection.select({ nodeIds: ['n1', 'n2'], spaceIds: ['s1'] }))

    act(() => {
      commitCanvasDocument(A, document => ({
        ...document,
        nodes: document.nodes.filter(node => node.id !== 'n1'),
        spaces: [],
      }))
    })

    expect(probe.readSelection().nodeIds).toEqual(['n2'])
    expect(probe.readSelection().spaceIds).toEqual([])
  })

  // As on the base, a selection write names an id the document does not have is pruned at once,
  // not at the next document change.
  it('drops a selected window id that is not in the document, as soon as it is selected', () => {
    seedWorkspaceCanvasStore({ workspaceId: A, nodes: createRowNodes(['n1']) })
    mount(A)

    act(() => probe.selection.setNodeIds(['n1', 'ghost']))

    expect(probe.readSelection().nodeIds).toEqual(['n1'])
  })

  it('closes the explorer of a Space the document no longer has, and only then', () => {
    seedWorkspaceCanvasStore({ workspaceId: A, spaces: [space('s1', [], true)] })
    const view = mount(A, { openExplorerSpaceId: 's1' })
    expect(closeSpaceExplorer).not.toHaveBeenCalled()

    act(() => {
      commitCanvasDocument(A, document => ({ ...document, spaces: [] }))
    })

    expect(closeSpaceExplorer).toHaveBeenCalled()
    view.unmount()
  })

  describe('the drag abort', () => {
    // Inner hands the change path's function; the effect calls it with the committed nodes each
    // time they change, so a window removed mid-drag reaches it as a node that is not there.
    it('gets the committed nodes on mount and on every change of them', () => {
      seedWorkspaceCanvasStore({ workspaceId: A, nodes: createRowNodes(['n1', 'n2']) })
      mount(A)
      expect(calls.abort).toHaveBeenCalled()
      expect(ids(calls.abort.mock.lastCall![0])).toEqual(['n1', 'n2'])

      act(() => {
        commitCanvasDocument(A, document => ({
          ...document,
          nodes: document.nodes.filter(node => node.id !== 'n2'),
        }))
      })

      expect(ids(calls.abort.mock.lastCall![0])).toEqual(['n1'])
    })

    it('is not called again for a write that leaves the nodes as they are', () => {
      seedWorkspaceCanvasStore({ workspaceId: A, nodes: createRowNodes(['n1']) })
      mount(A)
      const before = calls.abort.mock.calls.length

      act(() => {
        commitCanvasDocument(A, document => ({ ...document, activeSpaceId: null, spaces: [] }))
      })

      expect(calls.abort.mock.calls.length).toBe(before)
    })
  })

  describe('the focus target the navigation waits for', () => {
    it('is false until the window a node request names is in the document', () => {
      seedWorkspaceCanvasStore({ workspaceId: A, nodes: createRowNodes(['n1']) })
      mount(A, { focusNodeId: 'later' })
      expect(lastNavigation().focusTargetExists).toBe(false)

      act(() => {
        commitCanvasDocument(A, document => ({
          ...document,
          nodes: [...document.nodes, ...createRowNodes(['later'])],
        }))
      })

      expect(lastNavigation().focusTargetExists).toBe(true)
    })

    it('is true for a node request whose window is already there', () => {
      seedWorkspaceCanvasStore({ workspaceId: A, nodes: createRowNodes(['n1']) })
      mount(A, { focusNodeId: 'n1' })
      expect(lastNavigation().focusTargetExists).toBe(true)
    })

    it('is false for no request', () => {
      seedWorkspaceCanvasStore({ workspaceId: A, nodes: createRowNodes(['n1']) })
      mount(A)
      expect(lastNavigation().focusTargetExists).toBe(false)
    })

    // The base retried every Space request on each change of the nodes: a Space that arrives
    // after its request, with or without a rect, is served once it can be shown.
    it('turns true when the Space a request names arrives with a rect', () => {
      seedWorkspaceCanvasStore({ workspaceId: A })
      mount(A, { focusSpaceId: 'later' })
      expect(lastNavigation().focusTargetExists).toBe(false)

      act(() => {
        commitCanvasDocument(A, document => ({
          ...document,
          spaces: [space('later', [], true)],
        }))
      })

      expect(lastNavigation().focusTargetExists).toBe(true)
    })

    it('waits for a window of a Space that has no rect, then turns true', () => {
      seedWorkspaceCanvasStore({ workspaceId: A, spaces: [space('later', ['w1'], false)] })
      mount(A, { focusSpaceId: 'later' })
      expect(lastNavigation().focusTargetExists).toBe(false)

      act(() => {
        commitCanvasDocument(A, document => ({
          ...document,
          nodes: createRowNodes(['w1']),
        }))
      })

      expect(lastNavigation().focusTargetExists).toBe(true)
    })
  })

  describe('the test state', () => {
    it('is synced with the committed nodes, on mount and after a write', () => {
      seedWorkspaceCanvasStore({ workspaceId: A, nodes: createRowNodes(['n1']) })
      mount(A)
      expect(ids(calls.testSync.mock.lastCall![0])).toEqual(['n1'])

      act(() => {
        commitCanvasDocument(A, document => ({
          ...document,
          nodes: [...document.nodes, ...createRowNodes(['n2'])],
        }))
      })

      expect(ids(calls.testSync.mock.lastCall![0])).toEqual(['n1', 'n2'])
    })
  })

  describe('the created-node focus', () => {
    it('focuses a created window once the canvas can take the camera, and then forgets it', async () => {
      flow.initialized = true
      seedWorkspaceCanvasStore({ workspaceId: A, nodes: createRowNodes(['n1']) })
      mount(A)

      act(() => probe.ui.setPendingNodeFocus('n1'))
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 5))
      })

      expect(calls.focusNode).toHaveBeenCalledTimes(1)
      expect(calls.focusNode.mock.calls[0]![1].id).toBe('n1')
      expect(probe.readUi().pendingNodeFocusId).toBeNull()
    })

    // The request stays pending while its window is not in the document, and is served when the
    // nodes change to include it.
    it('retries when the window arrives after the request', async () => {
      flow.initialized = true
      seedWorkspaceCanvasStore({ workspaceId: A, nodes: createRowNodes(['n1']) })
      mount(A)
      act(() => probe.ui.setPendingNodeFocus('later'))
      expect(calls.focusNode).not.toHaveBeenCalled()

      act(() => {
        commitCanvasDocument(A, document => ({
          ...document,
          nodes: [...document.nodes, ...createRowNodes(['later'])],
        }))
      })
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 5))
      })

      expect(calls.focusNode).toHaveBeenCalled()
      expect(calls.focusNode.mock.calls.at(-1)![1].id).toBe('later')
      expect(probe.readUi().pendingNodeFocusId).toBeNull()
    })

    // A creation waits for React Flow's pan-zoom instance. A switch away and back must not let it
    // fire late: the pending id belongs to the store of the workspace it was made in.
    it('does not fire after the workspace was left and shown again', async () => {
      seedWorkspaceCanvasStore({ workspaceId: A, nodes: createRowNodes(['n1']) })
      useAppStore.setState({
        workspaces: [
          ...useAppStore.getState().workspaces,
          { ...useAppStore.getState().workspaces[0]!, id: B, nodes: [] },
        ],
      })
      const view = mount(A)
      act(() => probe.ui.setPendingNodeFocus('n1'))
      expect(calls.focusNode).not.toHaveBeenCalled()

      view.show(B)
      view.show(A)
      flow.initialized = true
      view.show(A)
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 5))
      })

      expect(calls.focusNode).not.toHaveBeenCalled()
    })
  })
})
