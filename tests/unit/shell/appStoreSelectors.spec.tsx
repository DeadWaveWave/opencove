import React from 'react'
import { act, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  selectActiveWorkspaceName,
  selectActiveWorkspacePath,
  selectActiveWorkspaceTarget,
  selectWorkspaceIds,
  useAppStoreSelection,
  useAppStoreWhileActive,
} from '../../../src/app/renderer/shell/store/appStoreSelectors'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import { isDeepEqual } from '../../../src/app/renderer/shell/utils/isDeepEqual'
import type { WorkspaceState } from '../../../src/contexts/workspace/presentation/renderer/types'

const project = (id: string, extra: Partial<WorkspaceState> = {}) =>
  ({
    id,
    name: `Name ${id}`,
    path: `/tmp/${id}`,
    worktreesRoot: `/wt/${id}`,
    environmentVariables: { K: id },
    activeSpaceId: `${id}-space`,
    nodes: [],
    spaces: [],
    ...extra,
  }) as unknown as WorkspaceState

afterEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('useAppStoreWhileActive', () => {
  function Probe({ active, renders }: { active: boolean; renders: number[] }) {
    const count = useAppStoreWhileActive(active, state => state.workspaces.length, -1)
    renders.push(count)
    return <span data-testid="count">{count}</span>
  }

  it('answers the constant and does not render for writes while it is not active', () => {
    useAppStore.setState({ workspaces: [project('a')] })
    const renders: number[] = []
    render(<Probe active={false} renders={renders} />)
    act(() => useAppStore.setState({ workspaces: [project('a'), project('b')] }))
    expect(renders).toEqual([-1])
  })

  it('answers the current selection as soon as it becomes active, and follows writes', () => {
    useAppStore.setState({ workspaces: [project('a')] })
    const renders: number[] = []
    const view = render(<Probe active={false} renders={renders} />)
    act(() => useAppStore.setState({ workspaces: [project('a'), project('b')] }))
    view.rerender(<Probe active renders={renders} />)
    expect(renders.at(-1)).toBe(2)
    act(() => useAppStore.setState({ workspaces: [project('a'), project('b'), project('c')] }))
    expect(renders.at(-1)).toBe(3)
    view.rerender(<Probe active={false} renders={renders} />)
    expect(renders.at(-1)).toBe(-1)
  })
})

describe('useAppStoreSelection', () => {
  it('renders only when the comparison says the selection changed', () => {
    useAppStore.setState({ workspaces: [project('a')] })
    let renders = 0
    function Probe() {
      renders += 1
      useAppStoreSelection(selectWorkspaceIds, (left, right) => isDeepEqual(left, right))
      return null
    }
    render(<Probe />)
    act(() => useAppStore.setState({ workspaces: [project('a', { name: 'Renamed' })] }))
    expect(renders).toBe(1)
    act(() => useAppStore.setState({ workspaces: [project('a'), project('b')] }))
    expect(renders).toBe(2)
  })
})

describe('active workspace selectors', () => {
  it('select the shown workspace, and nothing without one', () => {
    useAppStore.setState({ workspaces: [project('a'), project('b')], activeWorkspaceId: 'b' })
    const state = useAppStore.getState()
    expect(selectActiveWorkspaceName(state)).toBe('Name b')
    expect(selectActiveWorkspacePath(state)).toBe('/tmp/b')
    expect(selectActiveWorkspaceTarget(state)).toEqual({
      id: 'b',
      path: '/tmp/b',
      environmentVariables: { K: 'b' },
      worktreesRoot: '/wt/b',
      activeSpaceId: 'b-space',
    })
    useAppStore.setState({ activeWorkspaceId: null })
    expect(selectActiveWorkspaceName(useAppStore.getState())).toBeNull()
    expect(selectActiveWorkspaceTarget(useAppStore.getState())).toBeNull()
  })
})

describe('isDeepEqual', () => {
  it('compares plain data by value and anything else by identity', () => {
    expect(isDeepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(true)
    expect(isDeepEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false)
    expect(isDeepEqual([1], { 0: 1 })).toBe(false)
    expect(isDeepEqual(new Map([[1, 2]]), new Map([[1, 3]]))).toBe(false)
    expect(isDeepEqual(new Date(1), new Date(2))).toBe(false)
    const map = new Map()
    expect(isDeepEqual(map, map)).toBe(true)
  })
})
