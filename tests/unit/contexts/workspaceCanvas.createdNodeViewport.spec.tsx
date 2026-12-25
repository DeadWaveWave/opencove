import { act } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import { renderInCanvasDocument } from '../../support/canvasDocumentHarness'
import {
  seedWorkspaceCanvasStore,
  useWorkspaceCanvasStoreNodes,
} from '../../support/workspaceCanvasStoreHarness'
import { useCreatedNodeFocus } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useCreatedNodeFocus'
import type { CanvasUiState } from '../../../src/contexts/workspace/presentation/renderer/store/canvasStore.ui'
import { useCanvasUi } from '../../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext'
import { useWorkspaceCanvasNodesStore } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useNodesStore'
import { readDefaultAgentSettings } from '../../support/agentSettingsReader'

const { currentFlow } = vi.hoisted(() => ({
  currentFlow: { value: {} as Record<string, unknown> },
}))
vi.mock('@xyflow/react', async importOriginal => ({
  ...(await importOriginal<typeof import('@xyflow/react')>()),
  useReactFlow: () => currentFlow.value,
}))

const selectPendingNodeFocusId = (ui: CanvasUiState) => ui.pendingNodeFocusId

const canvas = document.createElement('div')

afterEach(() => {
  vi.useRealTimers()
  canvas.removeAttribute('data-cove-window-lod')
})

function renderNodesStore() {
  seedWorkspaceCanvasStore()
  return renderInCanvasDocument(() => {
    // The creator asks for the focus and `CanvasEffects` does it (S9 of #647).
    useCreatedNodeFocus(useCanvasUi(selectPendingNodeFocusId), useWorkspaceCanvasStoreNodes(), {
      current: canvas,
    })
    return useWorkspaceCanvasNodesStore({
      workspaceId: 'workspace-1',
      workspacePath: '',
      standardWindowSizeBucket: DEFAULT_AGENT_SETTINGS.standardWindowSizeBucket,
      browserDefaultMode: DEFAULT_AGENT_SETTINGS.browserDefaultMode,
      readAgentSettings: readDefaultAgentSettings,
    })
  })
}

function uninitializedViewport() {
  const setCenter = vi.fn(
    async (_x: number, _y: number, _options: unknown) =>
      currentFlow.value.viewportInitialized === true,
  )
  currentFlow.value = {
    viewportInitialized: false,
    getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
    setCenter,
  }
  return setCenter
}

describe('created node viewport readiness', () => {
  it('retains creation focus until the viewport can accept it, then consumes it once', () => {
    vi.useFakeTimers()
    const setCenter = uninitializedViewport()
    const { result, rerender } = renderNodesStore()
    act(() => {
      result.current.createNoteNode({ x: 2400, y: 1800 })
    })
    act(() => vi.runOnlyPendingTimers())
    expect(setCenter).not.toHaveBeenCalled()

    currentFlow.value = { ...currentFlow.value, viewportInitialized: true }
    rerender()
    expect(setCenter).toHaveBeenCalledTimes(1)
    expect(setCenter.mock.calls[0][0]).toBeGreaterThan(2400)
    expect(setCenter.mock.calls[0][1]).toBeGreaterThan(1800)
    act(() => vi.runOnlyPendingTimers())
    currentFlow.value = { ...currentFlow.value }
    rerender()
    expect(setCenter).toHaveBeenCalledTimes(1)
  })

  it('focuses only the latest creation when several nodes precede viewport initialization', () => {
    vi.useFakeTimers()
    const setCenter = uninitializedViewport()
    const { result, rerender } = renderNodesStore()
    act(() => {
      result.current.createNoteNode({ x: 300, y: 200 })
    })
    act(() => {
      result.current.createNoteNode({ x: 2400, y: 1800 })
    })
    act(() => vi.runOnlyPendingTimers())
    expect(setCenter).not.toHaveBeenCalled()

    currentFlow.value = { ...currentFlow.value, viewportInitialized: true }
    rerender()
    expect(setCenter).toHaveBeenCalledTimes(1)
    expect(setCenter.mock.calls[0][0]).toBeGreaterThan(2400)
    expect(setCenter.mock.calls[0][1]).toBeGreaterThan(1800)
  })

  it('opens a new window at a size to use where windows are drawn as cards', () => {
    vi.useFakeTimers()
    const setCenter = vi.fn(async () => true)
    currentFlow.value = {
      viewportInitialized: true,
      getViewport: () => ({ x: 0, y: 0, zoom: 0.4 }),
      setCenter,
    }
    const { result } = renderNodesStore()
    act(() => {
      result.current.createNoteNode({ x: 300, y: 200 })
    })
    act(() => vi.runOnlyPendingTimers())
    expect(setCenter.mock.calls.at(-1)).toMatchObject({ 2: { zoom: 0.4 } })

    canvas.setAttribute('data-cove-window-lod', 'glance')
    act(() => {
      result.current.createNoteNode({ x: 2400, y: 1800 })
    })
    act(() => vi.runOnlyPendingTimers())
    expect(setCenter.mock.calls.at(-1)).toMatchObject({ 2: { zoom: 0.6 } })
  })
})
