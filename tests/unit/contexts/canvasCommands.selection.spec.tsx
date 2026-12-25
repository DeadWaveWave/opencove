import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useComposedCanvasCommands } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useCanvasCommands'
import { useCanvasSelectionCommands } from '../../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext'
import { CanvasStoreTestProvider } from '../../support/canvasStoreTestHarness'

// S9 of #647, PR 5: the label colour command applies to the windows and Spaces that are selected when it
// runs, not to those of the render that made it (the composition runs in `WorkspaceCanvasInner`,
// which does not render for a selection change).

function sources(setNodeLabelColorOverride: () => void, setSpaceLabelColor = vi.fn()) {
  const group = (extra: Record<string, unknown> = {}) =>
    new Proxy(extra, {
      get: (target, member: string) => target[member] ?? vi.fn(),
    })
  return {
    nodeStore: group({ setNodeLabelColorOverride }),
    actionBar: group(),
    interactions: group(),
    createPluginNodeFromContextMenu: vi.fn(),
    agentSupport: group(),
    roleActions: group(),
    arrange: group(),
    spacesApi: group({ setSpaceLabelColor }),
    spaceDrag: group(),
    spaceUi: group(),
    directoryOps: group(),
    explorer: group(),
    noteToTask: group(),
    taskUi: group(),
    ownership: group(),
    shell: group(),
  }
}

describe('selection.setLabelColorOverride', () => {
  it('applies to the windows selected at the call, not at the render', () => {
    const setOverride = vi.fn()
    const { result } = renderHook(
      () => ({
        commands: useComposedCanvasCommands(sources(setOverride) as never),
        selection: useCanvasSelectionCommands(),
      }),
      { wrapper: CanvasStoreTestProvider },
    )
    const command = result.current.commands.selection.setLabelColorOverride

    act(() => {
      result.current.selection.setNodeIds(['a', 'b'])
    })
    act(() => {
      command('red' as never)
    })
    act(() => {
      result.current.selection.setNodeIds(['c'])
    })
    act(() => {
      command('blue' as never)
    })

    expect(setOverride.mock.calls).toEqual([
      [['a', 'b'], 'red'],
      [['c'], 'blue'],
    ])
  })

  it('colours the selected Spaces too, which have a colour or none but no default', () => {
    const setOverride = vi.fn()
    const setSpaceColor = vi.fn()
    // One set of functions, as in the app: the command keeps its identity.
    const functions = sources(setOverride, setSpaceColor) as never
    const { result } = renderHook(
      () => ({
        commands: useComposedCanvasCommands(functions),
        selection: useCanvasSelectionCommands(),
      }),
      { wrapper: CanvasStoreTestProvider },
    )
    const choose = (override: string | null) =>
      act(() => result.current.commands.selection.setLabelColorOverride(override as never))

    act(() => result.current.selection.select({ nodeIds: [], spaceIds: ['s1', 's2'] }))
    choose('red')
    choose('none')
    choose(null)
    expect(setOverride).not.toHaveBeenCalled()
    expect(setSpaceColor.mock.calls).toEqual([
      ['s1', 'red'],
      ['s2', 'red'],
      ['s1', null],
      ['s2', null],
    ])
  })
})
