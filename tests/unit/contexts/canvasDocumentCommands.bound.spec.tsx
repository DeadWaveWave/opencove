import React from 'react'
import { act, render } from '@testing-library/react'
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import {
  CanvasStoreProvider,
  useCanvasDocumentCommands,
  useCanvasWorktreeOperationCommands,
  type CanvasDocumentCommands,
} from '../../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext'
import { readWorkspaceDocument } from '../../../src/contexts/workspace/presentation/renderer/store/workspaceDocumentCommands'
import type {
  SpaceArchiveRecord,
  WorkspaceSpaceState,
  WorkspaceState,
} from '../../../src/contexts/workspace/presentation/renderer/types'
import { seedWorkspaceCanvasStore } from '../../support/workspaceCanvasStoreHarness'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'

// The windows leaf renders the real window component's stand-in, which hands the test the callback
// the archive flow is given.
const archiveFlow = vi.hoisted(() => ({
  append: undefined as undefined | ((record: SpaceArchiveRecord) => void),
}))

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/windows/SpaceWorktreeWindow',
  () => ({
    SpaceWorktreeWindow: (props: {
      onAppendSpaceArchiveRecord?: (r: SpaceArchiveRecord) => void
    }) => {
      archiveFlow.append = props.onAppendSpaceArchiveRecord
      return null
    },
  }),
)

import {
  CanvasCommandsProvider,
  createCanvasCommandsStub,
} from '../../support/canvasCommandsHarness'
import { WorkspaceCanvasWindows } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceCanvasWindows'

const A = 'ws-a'
const B = 'ws-b'

function space(id: string): WorkspaceSpaceState {
  return {
    id,
    name: id,
    directoryPath: '/tmp/repo',
    targetMountId: null,
    labelColor: null,
    nodeIds: [],
    rect: { x: 0, y: 0, width: 600, height: 400 },
  }
}

function workspace(id: string): WorkspaceState {
  return {
    id,
    name: id,
    path: `/tmp/${id}`,
    worktreesRoot: '',
    nodes: [],
    spaces: [space('s1')],
    activeSpaceId: null,
    spaceArchiveRecords: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    isMinimapVisible: false,
  }
}

function seedTwoWorkspaces(): void {
  seedWorkspaceCanvasStore({ workspaceId: A })
  useAppStore.setState({ workspaces: [workspace(A), workspace(B)], activeWorkspaceId: A })
}

const RECORD = { id: 'record-1' } as unknown as SpaceArchiveRecord

// #647 S9 (Decision 2): the canvas writes the three document fields through commands bound to its
// own workspace. Today the shell's handlers write "the workspace that is active when the call
// runs", and the Space archive flow calls one after three awaits.
// The worktree operations are the session's (#821 item 4): the windows leaf shows what that store
// holds, so the test opens one there, as the canvas does. Its id is the store's.
function OpenOperation(): null {
  const operations = useCanvasWorktreeOperationCommands()
  React.useLayoutEffect(() => {
    operations.open('s1', 'archive', { x: 0, y: 0 })
  }, [operations])
  return null
}

describe('the canvas document commands of a workspace', () => {
  function captureFromA(): { commandsOfA: CanvasDocumentCommands } {
    seedTwoWorkspaces()
    let shown = A
    const { result, rerender } = renderHook(() => useCanvasDocumentCommands(), {
      wrapper: ({ children }) => (
        <CanvasStoreProvider workspaceId={shown}>{children}</CanvasStoreProvider>
      ),
    })
    const commandsOfA = result.current
    act(() => {
      shown = B
      useAppStore.setState({ activeWorkspaceId: B })
    })
    rerender()
    expect(result.current).not.toBe(commandsOfA)
    return { commandsOfA }
  }

  it('append a Space archive record to the workspace of their render after a switch', () => {
    const { commandsOfA } = captureFromA()

    act(() => {
      commandsOfA.appendSpaceArchiveRecord(RECORD)
    })

    expect(readWorkspaceDocument(A)?.spaceArchiveRecords).toEqual([RECORD])
    expect(readWorkspaceDocument(B)?.spaceArchiveRecords).toEqual([])
  })

  it('set the minimap flag of the workspace of their render after a switch', () => {
    const { commandsOfA } = captureFromA()

    act(() => {
      commandsOfA.setMinimapVisible(true)
    })

    expect(readWorkspaceDocument(A)?.isMinimapVisible).toBe(true)
    expect(readWorkspaceDocument(B)?.isMinimapVisible).toBe(false)
  })

  it('set the active Space of the workspace of their render after a switch', () => {
    const { commandsOfA } = captureFromA()

    act(() => {
      commandsOfA.setActiveSpace('s1')
    })

    expect(readWorkspaceDocument(A)?.activeSpaceId).toBe('s1')
    expect(readWorkspaceDocument(B)?.activeSpaceId).toBeNull()
  })

  // The windows leaf gives the archive flow the bound command, not a prop of the shell: the flow's
  // record lands in the workspace it started in even when it completes after a switch.
  it('are what the worktree windows leaf hands the Space archive flow', () => {
    seedTwoWorkspaces()
    const commands = createCanvasCommandsStub()
    const leaf = (workspaceId: string) => (
      <CanvasStoreProvider workspaceId={workspaceId}>
        <CanvasCommandsProvider commands={commands}>
          <OpenOperation />
          <WorkspaceCanvasWindows
            taskTagOptions={[]}
            spaces={[space('s1')]}
            nodes={[]}
            workspacePath={`/tmp/${workspaceId}`}
            worktreesRoot=""
            agentSettings={DEFAULT_AGENT_SETTINGS}
          />
        </CanvasCommandsProvider>
      </CanvasStoreProvider>
    )
    const { rerender } = render(leaf(A))
    const appendFromA = archiveFlow.append
    expect(appendFromA).toBeTypeOf('function')

    rerender(leaf(B))
    act(() => {
      appendFromA?.(RECORD)
    })

    expect(readWorkspaceDocument(A)?.spaceArchiveRecords).toEqual([RECORD])
    expect(readWorkspaceDocument(B)?.spaceArchiveRecords).toEqual([])
  })
})
