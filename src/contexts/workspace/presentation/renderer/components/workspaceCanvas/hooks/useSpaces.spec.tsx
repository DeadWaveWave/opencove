import React from 'react'
import { act, render } from '@testing-library/react'
import { ReactFlowProvider, type Node, type ReactFlowInstance } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@app/renderer/shell/store/useAppStore'
import type { TerminalNodeData, WorkspaceSpaceState, WorkspaceState } from '../../../types'
import {
  commitCanvasDocument,
  setWorkspaceActiveSpace,
} from '../../../store/workspaceDocumentCommands'
import { useWorkspaceCanvasSpaces } from './useSpaces'
import { useCanvasUiCommands, useReadCanvasUi } from '../../../store/canvasStoreContext'
import { CanvasStoreTestProvider } from '../../../../../../../../tests/support/canvasStoreTestHarness'

const NODE: Node<TerminalNodeData> = {
  id: 'node-1',
  type: 'terminal',
  position: { x: 0, y: 0 },
  data: {
    sessionId: 'session-1',
    title: 'Terminal',
    width: 400,
    height: 300,
    kind: 'terminal',
    status: null,
    startedAt: null,
    endedAt: null,
    exitCode: null,
    lastError: null,
    scrollback: null,
    agent: null,
    task: null,
    note: null,
    image: null,
    document: null,
    website: null,
  },
}

const ACTIVE_SPACE: WorkspaceSpaceState = {
  id: 'space-1',
  name: 'Space 1',
  directoryPath: '/tmp/space-1',
  targetMountId: null,
  labelColor: null,
  nodeIds: [NODE.id],
  rect: {
    x: 0,
    y: 0,
    width: 600,
    height: 400,
  },
}

const SECOND_SPACE: WorkspaceSpaceState = {
  ...ACTIVE_SPACE,
  id: 'space-2',
  name: 'Space 2',
  nodeIds: [],
  rect: { x: 900, y: 0, width: 600, height: 400 },
}

type SpacesApi = ReturnType<typeof useWorkspaceCanvasSpaces>

function createReactFlow() {
  return {
    fitView: vi.fn(),
    setViewport: vi.fn(),
  } as unknown as ReactFlowInstance<Node<TerminalNodeData>>
}

function mountSpaces(reactFlow: ReactFlowInstance<Node<TerminalNodeData>>): {
  api: () => SpacesApi
  startRename: (spaceId: string) => void
  renaming: () => string | null
} {
  let api: SpacesApi | null = null
  let uiCommands: ReturnType<typeof useCanvasUiCommands> | null = null
  let readUi: ReturnType<typeof useReadCanvasUi> | null = null
  function Body(): React.JSX.Element {
    uiCommands = useCanvasUiCommands()
    readUi = useReadCanvasUi()
    const args = {
      workspaceId: 'workspace-1',
      workspacePath: '/tmp/workspace',
      focusNodeTargetZoom: 1,
      standardWindowSizeBucket: 'regular',
      reactFlow,
    } as const
    api = useWorkspaceCanvasSpaces(args)
    return <div />
  }
  render(
    <ReactFlowProvider>
      <CanvasStoreTestProvider workspaceId="workspace-1">
        <Body />
      </CanvasStoreTestProvider>
    </ReactFlowProvider>,
  )
  return {
    api: () => {
      if (!api) {
        throw new Error('the hook did not render')
      }
      return api
    },
    startRename: spaceId => act(() => uiCommands?.startSpaceRename(spaceId, 'draft')),
    renaming: () => readUi?.().spaceRename?.spaceId ?? null,
  }
}

describe('useWorkspaceCanvasSpaces', () => {
  // The hook reads the committed document, so the store holds the Spaces the canvas shows.
  beforeEach(() => {
    useAppStore.setState({
      workspaces: [
        {
          id: 'workspace-1',
          name: 'Workspace',
          path: '/tmp/workspace',
          worktreesRoot: '',
          nodes: [NODE],
          spaces: [ACTIVE_SPACE, SECOND_SPACE],
          activeSpaceId: 'space-1',
          spaceArchiveRecords: [],
          viewport: { x: 0, y: 0, zoom: 1 },
          isMinimapVisible: false,
        } as WorkspaceState,
      ],
      activeWorkspaceId: 'workspace-1',
    })
  })

  afterEach(() => {
    useAppStore.setState({ workspaces: [], activeWorkspaceId: null })
  })

  // #821 item 1: the camera moves for a command, never for a write of the active Space. A write
  // from the shell (the sidebar sends a request next to it), from the worker sync, from hydration or
  // from a removal moves nothing by itself.
  describe('a write of the active Space moves no camera', () => {
    it.each([
      [
        'to another Space, by the shell command',
        () => setWorkspaceActiveSpace('workspace-1', 'space-2'),
      ],
      ['to none, by the shell command', () => setWorkspaceActiveSpace('workspace-1', null)],
      [
        'to another Space, by a document write',
        () =>
          commitCanvasDocument('workspace-1', document => ({
            ...document,
            activeSpaceId: 'space-2',
          })),
      ],
      [
        'to none, by a document write',
        () =>
          commitCanvasDocument('workspace-1', document => ({ ...document, activeSpaceId: null })),
      ],
    ])('%s', (_name, write) => {
      const reactFlow = createReactFlow()
      mountSpaces(reactFlow)

      act(() => {
        write()
      })

      expect(reactFlow.fitView).not.toHaveBeenCalled()
      expect(reactFlow.setViewport).not.toHaveBeenCalled()
    })

    it('when the active Space disappears during archive', () => {
      const reactFlow = createReactFlow()
      mountSpaces(reactFlow)

      // Archiving removes the Space from the store, then the canvas renders without it.
      act(() => {
        commitCanvasDocument('workspace-1', document => ({ ...document, spaces: [] }))
      })

      expect(reactFlow.fitView).not.toHaveBeenCalled()
      expect(reactFlow.setViewport).not.toHaveBeenCalled()
    })
  })

  describe('the commands fly, every time they are called', () => {
    it('activateSpace writes the Space and flies to it, also when it is already active', () => {
      const reactFlow = createReactFlow()
      const spaces = mountSpaces(reactFlow)

      act(() => spaces.api().activateSpace('space-2'))
      expect(useAppStore.getState().workspaces[0].activeSpaceId).toBe('space-2')
      expect(reactFlow.setViewport).toHaveBeenCalledTimes(1)

      act(() => spaces.api().activateSpace('space-2'))
      expect(reactFlow.setViewport).toHaveBeenCalledTimes(2)
    })

    it('activateAllSpaces clears the Space and fits all Spaces, also when none is active', () => {
      const reactFlow = createReactFlow()
      const spaces = mountSpaces(reactFlow)

      act(() => spaces.api().activateAllSpaces())
      expect(useAppStore.getState().workspaces[0].activeSpaceId).toBeNull()
      expect(reactFlow.fitView).toHaveBeenCalledTimes(1)

      act(() => spaces.api().activateAllSpaces())
      expect(reactFlow.fitView).toHaveBeenCalledTimes(2)
    })

    it('a command ends a rename that is open', () => {
      const spaces = mountSpaces(createReactFlow())

      spaces.startRename('space-2')
      act(() => spaces.api().activateSpace('space-1'))
      expect(spaces.renaming()).toBeNull()

      spaces.startRename('space-2')
      act(() => spaces.api().activateAllSpaces())
      expect(spaces.renaming()).toBeNull()
    })

    it('activateSpace ignores a Space that does not exist', () => {
      const reactFlow = createReactFlow()
      const spaces = mountSpaces(reactFlow)

      act(() => spaces.api().activateSpace('missing'))

      expect(useAppStore.getState().workspaces[0].activeSpaceId).toBe('space-1')
      expect(reactFlow.setViewport).not.toHaveBeenCalled()
    })

    it('navigation by keyboard writes the Space and does not fly, without a flag to forget', () => {
      const reactFlow = createReactFlow()
      const spaces = mountSpaces(reactFlow)

      act(() => spaces.api().setActiveSpaceIdFromNodeNavigation('space-2'))
      expect(useAppStore.getState().workspaces[0].activeSpaceId).toBe('space-2')
      act(() => spaces.api().setActiveSpaceIdFromNodeNavigation(null))
      expect(useAppStore.getState().workspaces[0].activeSpaceId).toBeNull()

      expect(reactFlow.fitView).not.toHaveBeenCalled()
      expect(reactFlow.setViewport).not.toHaveBeenCalled()

      // A command after navigation is not swallowed by an earlier navigation.
      act(() => spaces.api().activateSpace('space-1'))
      expect(reactFlow.setViewport).toHaveBeenCalledTimes(1)
    })
  })
})
