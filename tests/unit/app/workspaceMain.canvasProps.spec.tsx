import React from 'react'
import { render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import {
  DEFAULT_WORKSPACE_MINIMAP_VISIBLE,
  DEFAULT_WORKSPACE_VIEWPORT,
  type WorkspaceState,
} from '../../../src/contexts/workspace/presentation/renderer/types'

const workspaceCanvasRenderSpy = vi.fn()

// Mirrors the real export: WorkspaceCanvas is React.memo, so a render reaches it only when a prop changes identity.
vi.mock('../../../src/contexts/workspace/presentation/renderer/components/WorkspaceCanvas', () => {
  return {
    WorkspaceCanvas: React.memo((props: { workspaceId: string }) => {
      workspaceCanvasRenderSpy(props)
      return <div data-testid="workspace-canvas">{props.workspaceId}</div>
    }),
  }
})

import { WorkspaceMain } from '../../../src/app/renderer/shell/components/WorkspaceMain'
import {
  approveTerminalFolder,
  retryTerminalPreparation,
} from '../../../src/app/renderer/shell/hooks/terminalPreparationRecovery'

function createWorkspace(id: string): WorkspaceState {
  return {
    id,
    name: id,
    path: `/tmp/${id}`,
    worktreesRoot: '',
    pullRequestBaseBranchOptions: [],
    nodes: [],
    viewport: DEFAULT_WORKSPACE_VIEWPORT,
    isMinimapVisible: DEFAULT_WORKSPACE_MINIMAP_VISIBLE,
    spaces: [],
    activeSpaceId: null,
    spaceArchiveRecords: [],
  }
}

afterEach(() => {
  workspaceCanvasRenderSpy.mockReset()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('WorkspaceMain canvas props', () => {
  // #427: the canvas's terminal commands act through the shell's recovery, one function each for
  // as long as the shell lives, so they never renew the canvas.
  it('hands the canvas the shell recovery functions', () => {
    render(
      <WorkspaceMain
        activeWorkspace={createWorkspace('workspace-1')}
        agentSettings={DEFAULT_AGENT_SETTINGS}
        terminalDisplayCalibration={null}
        focusRequest={null}
        isFocusNodeTargetZoomPreviewing={false}
        shortcutsEnabled
        onAddWorkspace={vi.fn()}
        onShowMessage={vi.fn()}
        onAppendSpaceArchiveRecord={vi.fn()}
        onMinimapVisibilityChange={vi.fn()}
        onChangePreserveWindowSizesOnArrange={vi.fn()}
        onActiveSpaceChange={vi.fn()}
        onOpenProjectContextMenu={vi.fn()}
      />,
    )

    const props = workspaceCanvasRenderSpy.mock.calls[0]![0] as Record<string, unknown>
    expect(props.retryNodePreparation).toBe(retryTerminalPreparation)
    expect(props.approveNodeFolder).toBe(approveTerminalFolder)
  })

  it('does not re-render the canvas when WorkspaceMain re-renders for a prop the canvas does not take', () => {
    const props = {
      activeWorkspace: createWorkspace('workspace-1'),
      agentSettings: DEFAULT_AGENT_SETTINGS,
      terminalDisplayCalibration: null,
      focusRequest: null,
      isFocusNodeTargetZoomPreviewing: false,
      shortcutsEnabled: true,
      onAddWorkspace: vi.fn(),
      onShowMessage: vi.fn(),
      onAppendSpaceArchiveRecord: vi.fn(),
      onMinimapVisibilityChange: vi.fn(),
      onChangePreserveWindowSizesOnArrange: vi.fn(),
      onActiveSpaceChange: vi.fn(),
      onOpenProjectContextMenu: vi.fn(),
    }

    const { rerender } = render(<WorkspaceMain {...props} />)
    expect(workspaceCanvasRenderSpy).toHaveBeenCalledTimes(1)

    // What an AppShell render does today: a fresh onAddWorkspace, every other prop unchanged.
    rerender(<WorkspaceMain {...props} onAddWorkspace={vi.fn()} />)
    rerender(<WorkspaceMain {...props} onAddWorkspace={vi.fn()} isSettingsPageOpen />)
    expect(workspaceCanvasRenderSpy).toHaveBeenCalledTimes(1)

    // The Space context menu still opens for the workspace the canvas shows.
    const { onOpenSpaceContextMenu } = workspaceCanvasRenderSpy.mock.calls[0]![0] as {
      onOpenSpaceContextMenu: (spaceId: string, anchor: { x: number; y: number }) => void
    }
    onOpenSpaceContextMenu('space-1', { x: 10, y: 20 })
    expect(props.onOpenProjectContextMenu).toHaveBeenCalledWith({
      workspaceId: 'workspace-1',
      x: 10,
      y: 20,
      target: { kind: 'space', workspaceId: 'workspace-1', spaceId: 'space-1' },
    })

    // A different workspace gets a callback bound to it.
    rerender(<WorkspaceMain {...props} activeWorkspace={createWorkspace('workspace-2')} />)
    const latest = workspaceCanvasRenderSpy.mock.lastCall![0] as {
      onOpenSpaceContextMenu: (spaceId: string, anchor: { x: number; y: number }) => void
    }
    latest.onOpenSpaceContextMenu('space-2', { x: 1, y: 2 })
    expect(props.onOpenProjectContextMenu).toHaveBeenLastCalledWith({
      workspaceId: 'workspace-2',
      x: 1,
      y: 2,
      target: { kind: 'space', workspaceId: 'workspace-2', spaceId: 'space-2' },
    })
  })

  // #647 S8: the canvas takes no viewport prop. The commit point writes the shown camera into the
  // workspace, which gives it a new `viewport` object on every settle; if that reached the canvas
  // it would render the canvas, and Inner with it, once per camera change.
  it('does not render the canvas for a workspace whose only change is its viewport', () => {
    const props = {
      activeWorkspace: createWorkspace('workspace-1'),
      agentSettings: DEFAULT_AGENT_SETTINGS,
      terminalDisplayCalibration: null,
      focusRequest: null,
      isFocusNodeTargetZoomPreviewing: false,
      shortcutsEnabled: true,
      onAddWorkspace: vi.fn(),
      onShowMessage: vi.fn(),
      onAppendSpaceArchiveRecord: vi.fn(),
      onMinimapVisibilityChange: vi.fn(),
      onChangePreserveWindowSizesOnArrange: vi.fn(),
      onActiveSpaceChange: vi.fn(),
      onOpenProjectContextMenu: vi.fn(),
    }

    const { rerender } = render(<WorkspaceMain {...props} />)
    expect(workspaceCanvasRenderSpy).toHaveBeenCalledTimes(1)

    rerender(
      <WorkspaceMain
        {...props}
        activeWorkspace={{ ...props.activeWorkspace, viewport: { x: -40, y: 12, zoom: 1.5 } }}
      />,
    )
    rerender(
      <WorkspaceMain
        {...props}
        activeWorkspace={{ ...props.activeWorkspace, viewport: { x: -90, y: 30, zoom: 1.5 } }}
      />,
    )

    expect(workspaceCanvasRenderSpy).toHaveBeenCalledTimes(1)
    expect(workspaceCanvasRenderSpy.mock.calls[0]![0]).not.toHaveProperty('viewport')
  })

  // #647 S9: the document reaches the canvas by subscription. A workspace whose only change is its
  // nodes or its Spaces would render the canvas, and Inner with it, once per write (every runtime
  // observation) if the shell handed them over as props.
  it('does not render the canvas for a workspace whose only change is its nodes or its Spaces', () => {
    const props = {
      activeWorkspace: createWorkspace('workspace-1'),
      agentSettings: DEFAULT_AGENT_SETTINGS,
      terminalDisplayCalibration: null,
      focusRequest: null,
      isFocusNodeTargetZoomPreviewing: false,
      shortcutsEnabled: true,
      onAddWorkspace: vi.fn(),
      onShowMessage: vi.fn(),
      onAppendSpaceArchiveRecord: vi.fn(),
      onMinimapVisibilityChange: vi.fn(),
      onChangePreserveWindowSizesOnArrange: vi.fn(),
      onActiveSpaceChange: vi.fn(),
      onOpenProjectContextMenu: vi.fn(),
    }

    const { rerender } = render(<WorkspaceMain {...props} />)
    expect(workspaceCanvasRenderSpy).toHaveBeenCalledTimes(1)

    rerender(
      <WorkspaceMain
        {...props}
        activeWorkspace={{
          ...props.activeWorkspace,
          nodes: [{ id: 'n1', position: { x: 0, y: 0 }, data: {} } as never],
        }}
      />,
    )
    rerender(
      <WorkspaceMain
        {...props}
        activeWorkspace={{
          ...props.activeWorkspace,
          spaces: [{ id: 's1' } as never],
          isMinimapVisible: !props.activeWorkspace.isMinimapVisible,
        }}
      />,
    )

    expect(workspaceCanvasRenderSpy).toHaveBeenCalledTimes(1)
    const canvasProps = workspaceCanvasRenderSpy.mock.calls[0]![0]
    for (const removed of [
      'nodes',
      'spaces',
      'isMinimapVisible',
      'onActiveSpaceChange',
      'onMinimapVisibilityChange',
      'onAppendSpaceArchiveRecord',
    ]) {
      expect(canvasProps).not.toHaveProperty(removed)
    }
  })

  // The commands read the settings through this reader when they run (S7, Decision 2), so it must
  // not renew the canvas, and it must answer with the app store's settings of that moment.
  it('gives the canvas one settings reader for its whole life, which reads the app store when called', () => {
    const props = {
      activeWorkspace: createWorkspace('workspace-1'),
      agentSettings: DEFAULT_AGENT_SETTINGS,
      terminalDisplayCalibration: null,
      focusRequest: null,
      isFocusNodeTargetZoomPreviewing: false,
      shortcutsEnabled: true,
      onAddWorkspace: vi.fn(),
      onShowMessage: vi.fn(),
      onAppendSpaceArchiveRecord: vi.fn(),
      onMinimapVisibilityChange: vi.fn(),
      onChangePreserveWindowSizesOnArrange: vi.fn(),
      onActiveSpaceChange: vi.fn(),
      onOpenProjectContextMenu: vi.fn(),
    }
    type CanvasProps = {
      readAgentSettings: () => typeof DEFAULT_AGENT_SETTINGS
      readTerminalDisplayCalibration: () => unknown
    }

    const { rerender } = render(<WorkspaceMain {...props} />)
    const first = (workspaceCanvasRenderSpy.mock.calls[0]![0] as CanvasProps).readAgentSettings

    // Another workspace, and settings the shell renders with: the same function.
    rerender(
      <WorkspaceMain
        {...props}
        activeWorkspace={createWorkspace('workspace-2')}
        agentSettings={{ ...DEFAULT_AGENT_SETTINGS, focusNodeTargetZoom: 0.4 }}
      />,
    )
    const second = (workspaceCanvasRenderSpy.mock.lastCall![0] as CanvasProps).readAgentSettings
    expect(second).toBe(first)
    // The calibration reader is as stable, and answers for the owner's applied calibration now.
    const readCalibration = (workspaceCanvasRenderSpy.mock.calls[0]![0] as CanvasProps)
      .readTerminalDisplayCalibration
    expect(
      (workspaceCanvasRenderSpy.mock.lastCall![0] as CanvasProps).readTerminalDisplayCalibration,
    ).toBe(readCalibration)
    expect(readCalibration()).toBeNull()

    // It answers with the store's settings at the call, not with the ones the shell rendered.
    const stored = { ...DEFAULT_AGENT_SETTINGS, focusNodeTargetZoom: 0.8 }
    useAppStore.setState({ agentSettings: stored })
    expect(first()).toBe(stored)
    const next = { ...stored, focusNodeOnClick: !stored.focusNodeOnClick }
    useAppStore.setState({ agentSettings: next })
    expect(first()).toBe(next)
  })
})
