import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useIssueReportUiDiagnostics } from '../../../src/app/renderer/shell/hooks/useIssueReportUiDiagnostics'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import { setWorkspaceViewport } from '../../../src/contexts/workspace/presentation/renderer/store/workspaceDocumentCommands'
import type { WorkspaceState } from '../../../src/contexts/workspace/presentation/renderer/types'
import { captureIssueReportUiGeometry } from '../../../src/contexts/issueReport/presentation/renderer/uiGeometryDiagnostics'
import { seedWorkspaceCanvasStore } from '../../support/workspaceCanvasStoreHarness'

const recordUiGeometryBreadcrumb = vi.hoisted(() => vi.fn())

vi.mock(
  '@contexts/issueReport/presentation/renderer/uiGeometryDiagnostics',
  async importOriginal => {
    const actual =
      await importOriginal<
        typeof import('@contexts/issueReport/presentation/renderer/uiGeometryDiagnostics')
      >()
    return {
      ...actual,
      captureCanvasGeometryDetails: () => ({}),
      captureWindowGeometryDetails: () => ({}),
      recordUiGeometryBreadcrumb: (
        ...args: Parameters<typeof actual.recordUiGeometryBreadcrumb>
      ) => {
        recordUiGeometryBreadcrumb(...args)
        actual.recordUiGeometryBreadcrumb(...args)
      },
    }
  },
)

function viewportBreadcrumbs(): unknown[][] {
  return recordUiGeometryBreadcrumb.mock.calls.filter(
    ([event]) => event === 'canvas-viewport-change',
  )
}

// S8 (#647), PR 2: the breadcrumb follows the committed camera of the shown workspace, because the
// shell no longer sees the call that wrote it.
describe('issue report diagnostics: canvas-viewport-change', () => {
  beforeEach(() => {
    seedWorkspaceCanvasStore({ workspaceId: 'a' })
    const [first] = useAppStore.getState().workspaces
    const second: WorkspaceState = {
      ...first,
      id: 'b',
      name: 'b',
      viewport: { x: 500, y: 600, zoom: 0.5 },
    }
    useAppStore.setState({ workspaces: [first, second] })
    recordUiGeometryBreadcrumb.mockClear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('records a direct committed change of the shown workspace, once, with the camera', () => {
    renderHook(() => useIssueReportUiDiagnostics())

    setWorkspaceViewport('a', { x: 10, y: 20, zoom: 1.5 })

    expect(viewportBreadcrumbs()).toEqual([['canvas-viewport-change', { x: 10, y: 20, zoom: 1.5 }]])
  })

  it('does not record a switch, which changes the camera that is shown but not a camera', () => {
    renderHook(() => useIssueReportUiDiagnostics())

    useAppStore.getState().setActiveWorkspaceId('b')
    useAppStore.getState().setActiveWorkspaceId('a')

    expect(viewportBreadcrumbs()).toEqual([])
  })

  it('records the first change after a switch, and none for a workspace that is not shown', () => {
    renderHook(() => useIssueReportUiDiagnostics())

    useAppStore.getState().setActiveWorkspaceId('b')
    setWorkspaceViewport('a', { x: 1, y: 1, zoom: 1 })
    expect(viewportBreadcrumbs()).toEqual([])

    setWorkspaceViewport('b', { x: 510, y: 600, zoom: 0.5 })
    expect(viewportBreadcrumbs()).toEqual([
      ['canvas-viewport-change', { x: 510, y: 600, zoom: 0.5 }],
    ])
  })

  it('records an applied change, not an equal call or an unrelated write', () => {
    renderHook(() => useIssueReportUiDiagnostics())

    setWorkspaceViewport('a', { x: 0, y: 0, zoom: 1 })
    useAppStore.getState().setWorkspaceName('a', 'renamed')

    expect(viewportBreadcrumbs()).toEqual([])
  })

  // The issue report states the camera of the last breadcrumb. A switch records none, so the hook
  // refreshes it: the report must show the camera of the workspace that is shown, without it moving.
  it("reports the shown workspace's camera after a switch, before it has moved", () => {
    renderHook(() => useIssueReportUiDiagnostics())

    setWorkspaceViewport('a', { x: 10, y: 20, zoom: 1.5 })
    expect(captureIssueReportUiGeometry().canvas.viewport).toEqual({ x: 10, y: 20, zoom: 1.5 })

    useAppStore.getState().setActiveWorkspaceId('b')
    expect(captureIssueReportUiGeometry().canvas.viewport).toEqual({ x: 500, y: 600, zoom: 0.5 })
    useAppStore.getState().setActiveWorkspaceId('a')
    expect(captureIssueReportUiGeometry().canvas.viewport).toEqual({ x: 10, y: 20, zoom: 1.5 })
  })
})
