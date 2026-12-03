import { createStore, type StoreApi } from 'zustand/vanilla'
import type {
  SpaceWorktreeOperationPhase,
  SpaceWorktreeOperationState,
} from '../components/workspaceCanvas/types'

export interface WorktreeOperationsState {
  /** The create and archive worktree windows that are open, in the order they were opened. */
  readonly operations: readonly SpaceWorktreeOperationState[]
  /** The id the next operation gets. Never reused. */
  readonly nextId: number
}

export interface WorktreeOperationsCommands {
  /** Opens a draft beside the running operations and returns its id. */
  open(
    spaceId: string,
    initialViewMode: SpaceWorktreeOperationState['initialViewMode'],
    anchor: { x: number; y: number },
  ): string
  /** A no-op for an operation that is not open. */
  close(operationId: string): void
  /** A no-op for an operation that is not open or already has the phase, so a late completion never reopens it. */
  setPhase(operationId: string, phase: SpaceWorktreeOperationPhase): void
}

export interface WorktreeOperationsStore {
  readonly api: Pick<
    StoreApi<WorktreeOperationsState>,
    'getState' | 'getInitialState' | 'subscribe'
  >
  readonly commands: WorktreeOperationsCommands
}

/**
 * The worktree windows are written by flows (create, archive) that finish after the user switched
 * workspace, and `main` kept them across a switch, so they belong to the session and not to the
 * canvas store of one workspace (D4 of #821, third lifetime). The provider creates this store once.
 */
export function createWorktreeOperationsStore(): WorktreeOperationsStore {
  const store = createStore<WorktreeOperationsState>(() => ({ operations: [], nextId: 0 }))
  const write = (recipe: (state: WorktreeOperationsState) => WorktreeOperationsState): void => {
    const current = store.getState()
    const next = recipe(current)
    if (next !== current) {
      store.setState(next, true)
    }
  }

  return {
    api: store,
    commands: {
      open: (spaceId, initialViewMode, anchor) => {
        let operationId = ''
        write(state => {
          operationId = `space-worktree-${state.nextId}`
          return {
            nextId: state.nextId + 1,
            operations: [
              ...state.operations.filter(operation => operation.phase === 'running'),
              { id: operationId, spaceId, initialViewMode, anchor, phase: 'draft' },
            ],
          }
        })
        return operationId
      },
      close: operationId =>
        write(state =>
          state.operations.some(operation => operation.id === operationId)
            ? {
                ...state,
                operations: state.operations.filter(operation => operation.id !== operationId),
              }
            : state,
        ),
      setPhase: (operationId, phase) =>
        write(state =>
          state.operations.some(
            operation => operation.id === operationId && operation.phase !== phase,
          )
            ? {
                ...state,
                operations: state.operations.map(operation =>
                  operation.id === operationId ? { ...operation, phase } : operation,
                ),
              }
            : state,
        ),
    },
  }
}
