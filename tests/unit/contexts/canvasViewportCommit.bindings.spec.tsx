import React, { useCallback, useMemo, useRef, useSyncExternalStore } from 'react'
import { act, cleanup, render } from '@testing-library/react'
import '../../support/fakeClockBeforeFlow'
import { ReactFlow, ReactFlowProvider, useStoreApi, type Node } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import { CanvasStoreProvider } from '../../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext'
import {
  bindWorkspaceDocumentStore,
  registerWorkspaceDocumentPersistFlush,
} from '../../../src/contexts/workspace/presentation/renderer/store/workspaceDocumentCommands'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import type { CanvasFocusRequest } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/types'
import {
  CanvasCommandsProvider,
  createCanvasCommandsStub,
} from '../../support/canvasCommandsHarness'
import { CanvasEffects } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/CanvasEffects'
import type {
  TerminalNodeData,
  WorkspaceState,
} from '../../../src/contexts/workspace/presentation/renderer/types'

// The commit point as `CanvasEffects` wires it: next to the real entry
// (`useViewportNavigation`) and the real focus-target-zoom preview, under a real React Flow whose
// d3 transitions run on the fake clock. The order `CanvasEffects` calls them in is what these rows pin:
// layout setups run in call order, so the commit point has to subscribe before the entry places
// the camera, and the preview (a passive effect) restores after the commit point has resumed.

const NO_NODES: Node<TerminalNodeData>[] = []
const NO_EDGES: never[] = []
const A = 'ws-a'
const B = 'ws-b'
const A_CAMERA = { x: 0, y: 0, zoom: 1 }
const B_CAMERA = { x: -500, y: -200, zoom: 0.5 }
const B_NODE = {
  id: 'b-node',
  position: { x: 2000, y: 1000 },
  data: { kind: 'note', width: 200, height: 100 },
} as unknown as Node<TerminalNodeData>

type Camera = { x: number; y: number; zoom: number }
interface Controls {
  preview: boolean
  targetZoom: number
  focusNodeId: string | null
  focusSequence: number
}

let controls: Controls
const listeners = new Set<() => void>()
function setControls(partial: Partial<Controls>): void {
  controls = { ...controls, ...partial }
  listeners.forEach(listener => listener())
}
function useControls(): Controls {
  return useSyncExternalStore(
    listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => controls,
  )
}

const round = (value: number) => Math.round(value * 1000) / 1000
let flowStoreRef: ReturnType<typeof useStoreApi> | null = null
let storeWrites: number

const commandsStub = createCanvasCommandsStub()

function alwaysFalse(): boolean {
  return false
}
function noop(): void {}

function MiniCanvas({ workspaceId }: { workspaceId: string }): React.JSX.Element {
  const c = useControls()
  const focusRequest = useMemo<CanvasFocusRequest | null>(
    () =>
      c.focusNodeId ? { kind: 'node', nodeId: c.focusNodeId, sequence: c.focusSequence } : null,
    [c.focusNodeId, c.focusSequence],
  )
  const viewport =
    useAppStore(
      state => state.workspaces.find(candidate => candidate.id === workspaceId)?.viewport,
    ) ?? A_CAMERA
  flowStoreRef = useStoreApi()
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const expandNode = useCallback(
    (id: string) => (id === 'b-node' && workspaceId === B ? B_NODE : undefined),
    [workspaceId],
  )
  return (
    <div ref={canvasRef} className="workspace-canvas">
      <ReactFlow
        nodes={NO_NODES}
        edges={NO_EDGES}
        defaultViewport={viewport}
        minZoom={0.1}
        maxZoom={2}
      />
      {/* The host's later sibling, as in the canvas: its effects run after the flow's. */}
      <CanvasCommandsProvider commands={commandsStub}>
        <CanvasEffects
          workspaceId={workspaceId}
          workspacePath={`/tmp/${workspaceId}`}
          canvasRef={canvasRef}
          shortcutsEnabled={true}
          activeSpaceId={null}
          agentSettings={DEFAULT_AGENT_SETTINGS}
          terminalDisplayMetrics={{ fontSize: 13 }}
          focusNodeTargetZoom={c.targetZoom}
          isFocusNodeTargetZoomPreviewing={c.preview}
          focusRequest={focusRequest}
          expandNode={expandNode}
          focusSpaceInViewport={alwaysFalse}
          focusAllInViewport={noop}
          requestNodeClose={async () => undefined}
          requestNodeDelete={noop}
          listAgentSessions={async () => []}
          abortDragIfGrabbedWindowGone={noop}
          openExplorerSpaceId={null}
          closeSpaceExplorer={noop}
        />
      </CanvasCommandsProvider>
    </div>
  )
}

function App(): React.JSX.Element {
  useAppStore(state => state.workspaces)
  const shown = useAppStore(state => state.activeWorkspaceId) ?? A
  return (
    <CanvasStoreProvider workspaceId={shown}>
      <ReactFlowProvider>
        <MiniCanvas workspaceId={shown} />
      </ReactFlowProvider>
    </CanvasStoreProvider>
  )
}

function workspace(id: string, viewport: Camera): WorkspaceState {
  return {
    id,
    name: id,
    path: `/tmp/${id}`,
    worktreesRoot: '',
    nodes: [],
    spaces: [],
    activeSpaceId: null,
    spaceArchiveRecords: [],
    viewport,
    isMinimapVisible: false,
  }
}

const camera = (): Camera => {
  const [x, y, zoom] = flowStoreRef!.getState().transform
  return { x: round(x), y: round(y), zoom: round(zoom) }
}
const committed = (id: string): Camera => {
  const viewport = useAppStore
    .getState()
    .workspaces.find(candidate => candidate.id === id)!.viewport
  return { x: round(viewport.x), y: round(viewport.y), zoom: round(viewport.zoom) }
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

let disposeFlush: (() => void) | null = null
let unsubscribe: (() => void) | null = null

beforeEach(() => {
  document.documentElement.dataset.opencoveTestViewportAnimation = 'true'
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => 1000,
  })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => 800,
  })
  Object.defineProperty(window, 'opencoveApi', {
    configurable: true,
    writable: true,
    value: {
      meta: { isTest: true, platform: 'darwin' },
      // The completion hook of CanvasEffects subscribes to the pty events.
      pty: {
        onData: () => () => undefined,
        onExit: () => () => undefined,
        onState: () => () => undefined,
        onMetadata: () => () => undefined,
      },
    },
  })
  useAppStore.setState({
    workspaces: [workspace(A, A_CAMERA), workspace(B, B_CAMERA)],
    activeWorkspaceId: A,
  })
  disposeFlush = registerWorkspaceDocumentPersistFlush(() => undefined)
  controls = { preview: false, targetZoom: 1, focusNodeId: null, focusSequence: 0 }
  storeWrites = 0
  unsubscribe = useAppStore.subscribe(() => {
    storeWrites += 1
  })
})

afterEach(() => {
  unsubscribe?.()
  vi.restoreAllMocks()
  cleanup()
  flowStoreRef = null
  disposeFlush?.()
  vi.clearAllTimers()
  useAppStore.setState(useAppStore.getInitialState(), true)
  bindWorkspaceDocumentStore(useAppStore)
})

async function mount(): Promise<void> {
  render(<App />)
  await advance(1)
  storeWrites = 0
}

describe('the commit point as CanvasEffects wires it', () => {
  it("commits B's focused camera when a switch carries a focus request that is placed instantly", async () => {
    // reduced motion: the entry places the target with duration 0, inside the switch commit
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        matches: query.includes('reduce'),
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
      }),
    })
    await mount()

    act(() => {
      setControls({ focusNodeId: 'b-node', focusSequence: 1 })
      useAppStore.setState({ activeWorkspaceId: B })
    })
    await advance(800)

    expect(camera()).not.toEqual(B_CAMERA)
    expect(committed(B)).toEqual(camera())
  })

  it('commits nothing when the preview ends: the restore comes after the commit point resumed', async () => {
    await mount()
    act(() => {
      flowStoreRef!.setState({ transform: [-50, 0, 1] })
    })
    await advance(300)
    const before = committed(A)
    expect(before).toEqual({ x: -50, y: 0, zoom: 1 })
    storeWrites = 0

    for (const targetZoom of [1.4, 1.7]) {
      act(() => setControls({ preview: true, targetZoom }))
      await advance(1)
    }
    await advance(400)
    expect(committed(A)).toEqual(before)

    act(() => setControls({ preview: false }))
    await advance(600)

    expect(camera()).toEqual(before)
    expect(committed(A)).toEqual(before)
    expect(storeWrites).toBe(0)
  })
})
