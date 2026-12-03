import { act } from '@testing-library/react'
import { useCallback, useRef } from 'react'
import type { Node } from '@xyflow/react'
import { vi } from 'vitest'
import { useAppStore } from '../../src/app/renderer/shell/store/useAppStore'
import { useWorkspaceCanvasSpaceExplorer } from '../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useSpaceExplorer'
import { useFilesystemNodes } from '../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useFilesystemNodes'
import { useWorkspaceDocumentNavigation } from '../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useWorkspaceDocumentNavigation'
import { useWorkspaceDocumentOpening } from '../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useWorkspaceDocumentOpening'
import type { WorkspaceDocumentOpeningArgs } from '../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useWorkspaceDocumentOpening'
import type {
  TerminalNodeData,
  WorkspaceSpaceState,
} from '../../src/contexts/workspace/presentation/renderer/types'
import type { CanvasInteractionCommands } from '../../src/contexts/workspace/presentation/renderer/store/canvasStore.interaction'
import { useReadCanvasDocument } from '../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext'
import type { NodeWorkerBinding } from '../../src/shared/types/nodeWorkerBinding'
import {
  documentOf,
  renderInTwoWorkspaces,
  sized,
  WORKSPACE_A as A,
  WORKSPACE_B as B,
  type RuntimeCanvasContext,
  type TwoWorkspaces,
} from './agentRuntimeHarness'
import { writerPin } from './stableNodeWriter'

// Renders the explorer, the document opening, the document navigation and the filesystem nodes in
// two workspaces, as the canvas wires them: the real node store of the shown workspace supplies
// the writers and the creators, the hooks under test read the document through their own readers.
// The flush spy and the store's notification count come from `renderInTwoWorkspaces`.

export const LOCAL: NodeWorkerBinding = { endpointId: 'local', mountId: null }
export const REMOTE: NodeWorkerBinding = { endpointId: 'remote', mountId: 'remote-mount' }

function baseData(overrides: Partial<TerminalNodeData>): TerminalNodeData {
  return {
    sessionId: '',
    title: 'node',
    width: 300,
    height: 200,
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
    ...overrides,
  }
}

export function documentNodeAt(
  id: string,
  uri: string,
  binding: NodeWorkerBinding = LOCAL,
  position = { x: 3000, y: 3000 },
): Node<TerminalNodeData> {
  return sized({
    id,
    type: 'documentNode',
    position,
    data: baseData({ kind: 'document', title: id, document: { uri }, workerBinding: binding }),
  })
}

export function folderNodeAt(
  id: string,
  uri: string,
  rootUri: string,
  position = { x: 3000, y: 3000 },
): Node<TerminalNodeData> {
  return sized({
    id,
    type: 'folderNode',
    position,
    data: baseData({
      kind: 'folder',
      title: id,
      workerBinding: LOCAL,
      folder: { uri, rootUri, viewMode: 'icons', expandedDirectoryUris: [] },
    }),
  })
}

export function terminalNodeAt(
  id: string,
  binding: NodeWorkerBinding = LOCAL,
  position = { x: 3000, y: 3000 },
): Node<TerminalNodeData> {
  return sized({
    id,
    type: 'terminalNode',
    position,
    data: baseData({ kind: 'terminal', sessionId: `${id}-session`, workerBinding: binding }),
  })
}

export function spaceAt(
  id: string,
  nodeIds: string[] = [],
  overrides: Partial<WorkspaceSpaceState> = {},
): WorkspaceSpaceState {
  return {
    id,
    name: id,
    directoryPath: `/tmp/${id}`,
    targetMountId: null,
    labelColor: null,
    nodeIds,
    rect: { x: 0, y: 0, width: 1200, height: 900 },
    ...overrides,
  }
}

/** A React Flow instance for a hook that only centres the viewport and converts points. */
export function reactFlowStub() {
  return {
    getZoom: () => 1,
    setCenter: vi.fn(),
    setViewport: vi.fn(),
    screenToFlowPosition: (point: { x: number; y: number }) => point,
  } as unknown as WorkspaceDocumentOpeningArgs['reactFlow']
}

type Documents = Parameters<typeof renderInTwoWorkspaces>[1]

export interface ExplorerRenderOptions {
  /**
   * Gives the hook the workspace id of workspace A for every render. Several callbacks list the id
   * among their dependencies, so a case that has to see the reader change on its own keeps it fixed.
   */
  fixedWorkspaceId?: boolean
  /** Stands in for the node store's creator, for a case in which no node is created. */
  createDocumentNode?: WorkspaceDocumentOpeningArgs['createDocumentNode']
  /** The same for the image creator of the explorer. */
  createImageNode?: () => Node<TerminalNodeData> | null
  /**
   * The explorer gets the creators of each render, not ones that call the latest render's: a call
   * of the render of A after a switch to B then creates in A, as the canvas's callback does.
   */
  creatorsOfRender?: boolean
}

function shownId(context: RuntimeCanvasContext, { fixedWorkspaceId }: ExplorerRenderOptions) {
  return fixedWorkspaceId ? A : context.workspaceId
}
function pinWriter({ fixedWorkspaceId }: ExplorerRenderOptions): void {
  // A case that has to see the reader change on its own keeps the writer still too.
  writerPin.stable = fixedWorkspaceId === true
}

/** A function that keeps its identity and calls the latest one, so that it cannot rebuild a callback. */
function useStable<Args extends unknown[], Result>(
  fn: (...args: Args) => Result,
): (...args: Args) => Result {
  const latest = useRef(fn)
  latest.current = fn
  return useCallback((...args: Args) => latest.current(...args), [])
}

/**
 * `expandNode` as the collapse owner answers it: the node of the store, expanded as it is. One
 * function for every render, so that it cannot rebuild a callback that depends on it.
 */
function stableExpandNode() {
  return vi.fn((id: string) =>
    [A, B].flatMap(workspaceId => documentOf(workspaceId).nodes).find(node => node.id === id),
  )
}

export function renderOpening(documents?: Documents, options: ExplorerRenderOptions = {}) {
  pinWriter(options)
  const reactFlow = reactFlowStub()
  const expandNode = stableExpandNode()
  const rendered = renderInTwoWorkspaces(context => {
    const workspaceId = shownId(context, options)
    // The creators change with the workspace; a case that pins a reader keeps them still.
    const createDocumentNode = useStable(
      options.createDocumentNode ?? context.nodeStore.createDocumentNode,
    )
    return useWorkspaceDocumentOpening({
      workspaceId,
      reactFlow,
      createDocumentNode: createDocumentNode,
      expandNode,
    })
  }, documents)
  return { ...rendered, reactFlow, expandNode }
}

export function renderNavigation(
  documents?: Documents,
  options: ExplorerRenderOptions & { openExplorerSpaceId?: string | null } = {},
) {
  pinWriter(options)
  const reactFlow = reactFlowStub()
  const expandNode = stableExpandNode()
  const openSpaceExplorer = vi.fn()
  const rendered = renderInTwoWorkspaces(context => {
    const workspaceId = shownId(context, options)
    // The creators change with the workspace; a case that pins a reader keeps them still.
    const createDocumentNode = useStable(
      options.createDocumentNode ?? context.nodeStore.createDocumentNode,
    )
    return useWorkspaceDocumentNavigation({
      workspaceId,
      reactFlow,
      createDocumentNode: createDocumentNode,
      expandNode,
      openSpaceExplorer,
      openExplorerSpaceId: options.openExplorerSpaceId ?? null,
    })
  }, documents)
  return { ...rendered, reactFlow, openSpaceExplorer }
}

export function renderFilesystemNodes(documents?: Documents, options: ExplorerRenderOptions = {}) {
  pinWriter(options)
  const onShowMessage = vi.fn()
  const rendered = renderInTwoWorkspaces(context => {
    const workspaceId = shownId(context, options)
    // The creators change with the workspace; a case that pins a reader keeps them still.
    const createDocumentNode = useStable(
      options.createDocumentNode ?? context.nodeStore.createDocumentNode,
    )
    const createFolderNode = useStable(context.nodeStore.createFolderNode)
    return useFilesystemNodes({
      workspaceId,
      workspacePath: `/tmp/${workspaceId}`,
      createDocumentNode,
      createFolderNode,
      onShowMessage,
    })
  }, documents)
  return { ...rendered, onShowMessage }
}

export function renderExplorer(documents?: Documents, options: ExplorerRenderOptions = {}) {
  pinWriter(options)
  const reactFlow = reactFlowStub()
  const canvasRef = { current: document.createElement('div') }
  const nodeDragSession = {
    beginNodeDragSession: vi.fn(),
    endNodeDragSession: vi.fn(),
    clearNodeDragProjection: vi.fn(),
    projectNodeDrag: vi.fn(({ currentNodes }: { currentNodes: Node<TerminalNodeData>[] }) => ({
      nextNodes: currentNodes,
      nextDraggedNodePositionById: new Map(),
    })),
  }
  const finalizeDraggedNodeDrop = vi.fn()
  let latestInteraction: CanvasInteractionCommands | null = null
  const expandNode = stableExpandNode()
  const rendered = renderInTwoWorkspaces(context => {
    latestInteraction = context.interaction
    const workspaceId = shownId(context, options)
    const readDocument = useReadCanvasDocument()
    // The creators change with the workspace; a case that pins a reader keeps them still.
    const createDocumentNode = useStable(
      options.createDocumentNode ?? context.nodeStore.createDocumentNode,
    )
    const stableCreateImageNode = useStable(
      options.createImageNode ?? context.nodeStore.createImageNode,
    )
    const createImageNode = options.creatorsOfRender
      ? (options.createImageNode ?? context.nodeStore.createImageNode)
      : stableCreateImageNode
    const explorer = useWorkspaceCanvasSpaceExplorer({
      workspaceId,
      canvasRef,
      // The Spaces of the provider's workspace when this renders, as the canvas passes them.
      spaces: readDocument().spaces,
      reactFlow: reactFlow as never,
      nodeDragSession: nodeDragSession as never,
      finalizeDraggedNodeDrop,
      createDocumentNode: createDocumentNode,
      createImageNode,
      expandNode,
      standardWindowSizeBucket: 'regular',
    })
    // The explorer's state is the `ui` slice's (#821 item 4): a case reads it through the reader.
    return { ...explorer, readUi: context.readUi }
  }, documents)
  /** Begins a node drag session in the canvas store, as `beginNodeDragSession` does. */
  const beginDragBaseline = () =>
    act(() =>
      latestInteraction?.setNodeDragBaseline({ positions: new Map(), spaceRects: new Map() }),
    )
  return { ...rendered, reactFlow, nodeDragSession, finalizeDraggedNodeDrop, beginDragBaseline }
}

/** Shows workspace B in the app store while the hook stays rendered under workspace A. */
export function displayBWhileRenderingA({ view }: Pick<TwoWorkspaces<unknown>, 'view'>): void {
  act(() => {
    useAppStore.setState({ activeWorkspaceId: B })
    view.rerender()
  })
}
