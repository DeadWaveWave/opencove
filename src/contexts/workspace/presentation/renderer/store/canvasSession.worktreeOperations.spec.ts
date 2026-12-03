import { describe, expect, it, vi } from 'vitest'
import { createWorktreeOperationsStore } from './canvasSession.worktreeOperations'

// #821 item 4, rule of L1: the create and archive worktree windows are written by flows that
// finish after the user switched workspace, so they live in a store that outlives the canvas store
// of a workspace. Every command is an equal-value no-op.

function observed() {
  const store = createWorktreeOperationsStore()
  const listener = vi.fn()
  store.api.subscribe(listener)
  return { ...store, listener, operations: () => store.api.getState().operations }
}

describe('the worktree operations store', () => {
  it('starts empty', () => {
    const { operations } = observed()

    expect(operations()).toEqual([])
  })

  it('opens a draft, returns its id, and keeps only the running operations beside it', () => {
    const { commands, operations } = observed()

    const first = commands.open('space-1', 'create', { x: 1, y: 2 })
    expect(operations()).toEqual([
      {
        id: first,
        spaceId: 'space-1',
        initialViewMode: 'create',
        anchor: { x: 1, y: 2 },
        phase: 'draft',
      },
    ])

    commands.setPhase(first, 'running')
    const second = commands.open('space-2', 'archive', { x: 3, y: 4 })
    expect(second).not.toBe(first)
    expect(operations().map(operation => [operation.id, operation.phase])).toEqual([
      [first, 'running'],
      [second, 'draft'],
    ])

    const third = commands.open('space-3', 'create', { x: 0, y: 0 })
    expect(operations().map(operation => operation.id)).toEqual([first, third])
  })

  it('never reuses an id, also after the operation was closed', () => {
    const { commands } = observed()

    const first = commands.open('space-1', 'create', { x: 0, y: 0 })
    commands.close(first)
    const second = commands.open('space-1', 'create', { x: 0, y: 0 })

    expect(second).not.toBe(first)
  })

  it('closes an operation, and a write to a closed one is a no-op', () => {
    const { commands, operations, listener } = observed()
    const id = commands.open('space-1', 'create', { x: 0, y: 0 })
    commands.close(id)
    expect(operations()).toEqual([])
    listener.mockClear()

    commands.close(id)
    commands.setPhase(id, 'error')

    expect(operations()).toEqual([])
    expect(listener).not.toHaveBeenCalled()
  })

  it('notifies nobody for an equal phase', () => {
    const { commands, listener } = observed()
    const id = commands.open('space-1', 'create', { x: 0, y: 0 })
    listener.mockClear()

    commands.setPhase(id, 'draft')

    expect(listener).not.toHaveBeenCalled()
  })

  it('changes the phase of the operation it names and no other', () => {
    const { commands, operations } = observed()
    const first = commands.open('space-1', 'create', { x: 0, y: 0 })
    commands.setPhase(first, 'running')
    const second = commands.open('space-2', 'create', { x: 0, y: 0 })

    commands.setPhase(second, 'running')
    commands.setPhase(first, 'error')

    expect(operations().map(operation => [operation.id, operation.phase])).toEqual([
      [first, 'error'],
      [second, 'running'],
    ])
  })
})
