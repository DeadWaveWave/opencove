import React from 'react'
import { act, render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Node } from '@xyflow/react'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import {
  CanvasStoreProvider,
  useCanvasSelectionCommands,
} from '../../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext'
import type { TerminalNodeData } from '../../../src/contexts/workspace/presentation/renderer/types'
import {
  CanvasCommandsProvider,
  createCanvasCommandsStub,
} from '../../support/canvasCommandsHarness'
import { createRowNodes } from '../../support/canvasSelectionFixtures'
import { pixelNode } from './workspacePixelLayer.fixtures'

// The context menu is a recorder: what the menus leaf computes for it is what the spec reads.
const menu = vi.hoisted(() => ({
  last: null as null | {
    canConvertSelectedNoteToTask: boolean
    isConvertSelectedNoteToTaskDisabled: boolean
  },
}))

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceContextMenu',
  () => ({
    WorkspaceContextMenu: (props: {
      canConvertSelectedNoteToTask: boolean
      isConvertSelectedNoteToTaskDisabled: boolean
    }) => {
      menu.last = props
      return null
    },
  }),
)
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceSpaceActionMenu',
  () => ({ WorkspaceSpaceActionMenu: () => null }),
)

import { WorkspaceCanvasMenus } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceCanvasMenus'

let selection: ReturnType<typeof useCanvasSelectionCommands>
function Probe(): null {
  selection = useCanvasSelectionCommands()
  return null
}

function mount(nodes: Node<TerminalNodeData>[]) {
  const props = {
    nodes,
    spaces: [],
    workspaceId: 'workspace-1',
    workspacePath: '/tmp/repo',
    agentSettings: DEFAULT_AGENT_SETTINGS,
  } as unknown as React.ComponentProps<typeof WorkspaceCanvasMenus>
  return render(
    <CanvasStoreProvider workspaceId="workspace-1">
      <Probe />
      <CanvasCommandsProvider commands={createCanvasCommandsStub()}>
        <WorkspaceCanvasMenus {...props} />
      </CanvasCommandsProvider>
    </CanvasStoreProvider>,
  )
}

const note = (id: string, text: string) => {
  const [node] = createRowNodes([id])
  return { ...node, data: { ...node.data, note: { text } } } as Node<TerminalNodeData>
}

describe('the menus leaf and note to task', () => {
  it('offers the conversion of the one selected note, enabled when it has text', () => {
    mount([note('a', 'text'), note('b', 'other')])

    act(() => selection.setNodeIds(['a']))

    expect(menu.last).toMatchObject({
      canConvertSelectedNoteToTask: true,
      isConvertSelectedNoteToTaskDisabled: false,
    })
  })

  it('offers it disabled for an empty note', () => {
    mount([note('a', '  ')])

    act(() => selection.setNodeIds(['a']))

    expect(menu.last).toMatchObject({
      canConvertSelectedNoteToTask: true,
      isConvertSelectedNoteToTaskDisabled: true,
    })
  })

  // As on the base: a note window without note data still offers the entry, disabled.
  it('offers it disabled for a note window that has no note data', () => {
    const [node] = createRowNodes(['a'])
    mount([{ ...node, data: { ...node.data, note: null } } as Node<TerminalNodeData>])

    act(() => selection.setNodeIds(['a']))

    expect(menu.last).toMatchObject({
      canConvertSelectedNoteToTask: true,
      isConvertSelectedNoteToTaskDisabled: true,
    })
  })

  it('does not offer it for two selected windows, for another kind of window, or for none', () => {
    mount([note('a', 'text'), note('b', 'other'), { ...pixelNode(), id: 't' }])
    expect(menu.last?.canConvertSelectedNoteToTask).toBe(false)

    act(() => selection.setNodeIds(['a', 'b']))
    expect(menu.last?.canConvertSelectedNoteToTask).toBe(false)

    act(() => selection.setNodeIds(['t']))
    expect(menu.last?.canConvertSelectedNoteToTask).toBe(false)

    act(() => selection.setNodeIds(['a']))
    expect(menu.last?.canConvertSelectedNoteToTask).toBe(true)

    act(() => selection.setNodeIds([]))
    expect(menu.last?.canConvertSelectedNoteToTask).toBe(false)
  })
})
