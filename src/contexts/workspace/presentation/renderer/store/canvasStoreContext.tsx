import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from 'react'
import { useStore } from 'zustand'
import { createCanvasStore, type CanvasStore } from './canvasStore'
import type { CanvasInteractionCommands, CanvasInteractionState } from './canvasStore.interaction'
import type { CanvasSelectionCommands, CanvasSelectionState } from './canvasStore.selection'
import type { CanvasUiCommands, CanvasUiState } from './canvasStore.ui'
import {
  DEFAULT_WORKSPACE_VIEWPORT,
  type SpaceArchiveRecord,
  type WorkspaceSpaceState,
  type WorkspaceViewport,
} from '../types'
import {
  createWorktreeOperationsStore,
  type WorktreeOperationsCommands,
  type WorktreeOperationsState,
  type WorktreeOperationsStore,
} from './canvasSession.worktreeOperations'
import type { WorkspaceDocument } from './workspaceDocument'
import {
  appendWorkspaceSpaceArchiveRecord,
  commitCanvasDocument,
  readWorkspaceDocument,
  requestWorkspaceDocumentPersistFlush,
  setWorkspaceActiveSpace,
  setWorkspaceMinimapVisible,
  setWorkspaceViewport,
  subscribeWorkspaceDocument,
  type WorkspaceDocumentCommandResult,
} from './workspaceDocumentCommands'

interface CanvasStoreEntry {
  readonly workspaceId: string
  readonly store: CanvasStore
  /**
   * Whether this entry is the canvas session that is on screen. A session ends when its provider
   * unmounts or replaces the entry for another workspace, so A to B to A makes a new A and the
   * first one stays ended. Set by the provider in a layout effect (its cleanup runs before the
   * children's layout effects of the next commit, so the entry of a switch is never seen as ended).
   */
  readonly lifetime: { ended: boolean }
}

const CanvasStoreContext = createContext<CanvasStoreEntry | null>(null)
/** The session-lifetime store of the worktree windows; one per provider, whatever the workspace. */
const WorktreeOperationsContext = createContext<WorktreeOperationsStore | null>(null)

/** What a canvas reads when its workspace is gone. */
const EMPTY_WORKSPACE_DOCUMENT: WorkspaceDocument = Object.freeze({
  nodes: Object.freeze([]) as unknown as WorkspaceDocument['nodes'],
  spaces: Object.freeze([]) as unknown as WorkspaceDocument['spaces'],
  activeSpaceId: null,
  spaceArchiveRecords: Object.freeze([]) as unknown as WorkspaceDocument['spaceArchiveRecords'],
  viewport: Object.freeze({ ...DEFAULT_WORKSPACE_VIEWPORT }),
  isMinimapVisible: false,
})

/**
 * Owns one canvas store per workspace id; a new id gets a new store in the same render. Three
 * lifetimes (D4 of #821): what is reset per workspace (the store is empty); what is carried over
 * when the store is made, as the previous one had it (the magnetic-snapping toggle of Decision 10
 * of #738, the explorer clipboard and the detected input mode, all written synchronously); and
 * what the session owns (the worktree windows), which flows write after a switch and which lives
 * in a second store made once here. A value belongs to the third lifetime when something async
 * writes it and a switch must not strand that write.
 */
export function CanvasStoreProvider({
  workspaceId,
  children,
}: {
  workspaceId: string
  children: ReactNode
}): ReactElement {
  const [operationsStore] = useState(createWorktreeOperationsStore)
  const [entry, setEntry] = useState<CanvasStoreEntry>(() => ({
    workspaceId,
    store: createCanvasStore(),
    lifetime: { ended: false },
  }))

  let current = entry
  if (entry.workspaceId !== workspaceId) {
    const { interaction, ui } = entry.store.api.getState()
    current = {
      workspaceId,
      store: createCanvasStore({
        magneticSnappingEnabled: interaction.magneticSnappingEnabled,
        explorerClipboard: ui.explorerClipboard,
        detectedInputMode: ui.detectedInputMode,
      }),
      lifetime: { ended: false },
    }
    setEntry(current)
  }

  useLayoutEffect(() => {
    const { lifetime } = current
    // A strict-mode pass runs the cleanup and the effect again on the same entry.
    lifetime.ended = false
    return () => {
      lifetime.ended = true
    }
  }, [current])

  return (
    <WorktreeOperationsContext value={operationsStore}>
      <CanvasStoreContext value={current}>{children}</CanvasStoreContext>
    </WorktreeOperationsContext>
  )
}

function useWorktreeOperationsStore(): WorktreeOperationsStore {
  const store = useContext(WorktreeOperationsContext)
  if (!store) {
    throw new Error('canvas store hooks need CanvasStoreProvider')
  }
  return store
}

/**
 * Subscribes to the worktree windows, which the session owns and which survive a workspace switch.
 * The selector must be a module-scope `const` arrow function that returns a stored value.
 */
export function useCanvasWorktreeOperations<T>(selector: (state: WorktreeOperationsState) => T): T {
  return useStore(useWorktreeOperationsStore().api, selector)
}

/**
 * A stable, non-subscribing reader of the worktree windows, for specs that assert what the session
 * holds.
 *
 * @internal
 */
export function useReadCanvasWorktreeOperationsForTests(): () => WorktreeOperationsState {
  const { api } = useWorktreeOperationsStore()
  return useCallback(() => api.getState(), [api])
}

export function useCanvasWorktreeOperationCommands(): WorktreeOperationsCommands {
  return useWorktreeOperationsStore().commands
}

function useCanvasStoreEntry(): CanvasStoreEntry {
  const entry = useContext(CanvasStoreContext)
  if (!entry) {
    throw new Error('canvas store hooks need CanvasStoreProvider')
  }
  return entry
}

function useCanvasStore(): CanvasStore {
  return useCanvasStoreEntry().store
}

/** Subscribes to the `ui` slice. The selector must return a stored value or a primitive. */
export function useCanvasUi<T>(selector: (ui: CanvasUiState) => T): T {
  const { api } = useCanvasStore()
  return useStore(api, state => selector(state.ui))
}

/** A stable reader for handlers: it does not subscribe, so callers do not re-render. */
export function useReadCanvasUi(): () => CanvasUiState {
  const { api } = useCanvasStore()
  return useCallback(() => api.getState().ui, [api])
}

export function useCanvasUiCommands(): CanvasUiCommands {
  return useCanvasStore().commands.ui
}

/** Subscribes to the `selection` slice. The selector must return a stored value or a primitive. */
export function useCanvasSelection<T>(selector: (selection: CanvasSelectionState) => T): T {
  const { api } = useCanvasStore()
  return useStore(api, state => selector(state.selection))
}

/** A stable reader for handlers: it does not subscribe, so callers do not re-render. */
export function useReadCanvasSelection(): () => CanvasSelectionState {
  const { api } = useCanvasStore()
  return useCallback(() => api.getState().selection, [api])
}

export function useCanvasSelectionCommands(): CanvasSelectionCommands {
  return useCanvasStore().commands.selection
}

interface InteractionSnapshot<T> {
  readonly api: CanvasStore['api']
  readonly value: T
}

/**
 * Subscribes to the `interaction` slice, and is the one place that decides when a gesture frame
 * renders its subscribers (arm B of #738, "Render priority"). The value lives in React state that
 * the store's `subscribe` sets, so a write from an animation frame renders at default priority,
 * after the frame, as the canvas's own `setState` calls do; a write from a discrete event renders
 * in that event's batch. `useStore` would render every write at sync
 * priority instead, inside the frame, and is deliberately not used here. Every subscriber of the
 * slice goes through this hook, so guides, previews and nodes stay in one lane.
 *
 * The selector must be a module-scope `const` arrow function that returns a field of the slice or
 * a primitive, never a new object or array: an inline function re-subscribes on every render and a
 * new value is never equal to the last one. `canvasUi.leafSubscribers.guard.spec.ts` reads every caller
 * and fails on either. In the render that receives a new store the hook returns that store's
 * value, never the old one's.
 */
export function useCanvasInteraction<T>(selector: (interaction: CanvasInteractionState) => T): T {
  const { api } = useCanvasStore()
  const [snapshot, setSnapshot] = useState<InteractionSnapshot<T>>(() => ({
    api,
    value: selector(api.getState().interaction),
  }))

  useLayoutEffect(() => {
    const sync = (): void => {
      const value = selector(api.getState().interaction)
      setSnapshot(previous =>
        previous.api === api && Object.is(previous.value, value) ? previous : { api, value },
      )
    }

    // A write between the render and this effect never reaches `subscribe`; read once.
    sync()
    return api.subscribe(sync)
  }, [api, selector])

  return snapshot.api === api ? snapshot.value : selector(api.getState().interaction)
}

/** A stable reader for handlers: it does not subscribe, so callers do not re-render. */
export function useReadCanvasInteraction(): () => CanvasInteractionState {
  const { api } = useCanvasStore()
  return useCallback(() => api.getState().interaction, [api])
}

export function useCanvasInteractionCommands(): CanvasInteractionCommands {
  return useCanvasStore().commands.interaction
}

/**
 * A stable function, per canvas session, that is true exactly while that session is shown: its
 * provider is still mounted for this entry. The canvas shows the shell's active workspace and the
 * provider follows it in the same render, so a switch to another workspace replaces the entry (A to
 * B to A makes a new A, and the first one stays ended) and unmounting the canvas ends it. A callback
 * that runs after an await, a frame or a timer asks it before it moves the camera or navigates the
 * shell (`useCanvasCamera` for the camera). The settings page keeps the canvas mounted, so it does
 * not make the function false. The app store's active workspace is not consulted: a render of A
 * that still exists is A's own authority, which the readers of this module rely on.
 */
export function useCanvasShown(): () => boolean {
  const entry = useCanvasStoreEntry()
  return useMemo(() => () => !entry.lifetime.ended, [entry])
}

/**
 * The workspace this canvas's provider was rendered for. A callback made in a render keeps the id
 * of that render: after a switch it still names the workspace it was made for.
 */
export function useCanvasWorkspaceId(): string {
  return useCanvasStoreEntry().workspaceId
}

/**
 * A stable reader of this canvas's committed document, as the app store holds it when it is
 * called. It does not subscribe, so callers do not re-render. It is bound to the workspace of the
 * render that created it: a callback made while workspace A was shown keeps reading A after a
 * switch. An empty document when the workspace is gone.
 */
export function useReadCanvasDocument(): () => WorkspaceDocument {
  const { workspaceId } = useCanvasStoreEntry()
  return useCallback(
    () => readWorkspaceDocument(workspaceId) ?? EMPTY_WORKSPACE_DOCUMENT,
    [workspaceId],
  )
}

/**
 * Subscribes to a part of this canvas's committed document, for a leaf that renders it. The
 * selector must be a module-scope function that returns a value the document stores (`document.nodes`)
 * or a primitive, never a new object or array: a new value is never equal to the last one, and the
 * leaf would render on every write to the app store. `canvasUi.leafSubscribers.guard.spec.ts` reads every
 * caller. The document is the one of the workspace of this render: in the render that receives a
 * new workspace the hook returns that workspace's value, and an empty document when it is gone.
 */
export function useCanvasDocument<T>(selector: (document: WorkspaceDocument) => T): T
/**
 * A subscription whose value depends on the caller's own inputs (a window's node id and data). The
 * selector is still one module-scope function: the inputs travel as arguments, passed on each call,
 * and the result is a primitive by type, so the leaf renders only when the value it shows changes.
 */
export function useCanvasDocument<
  T extends string | number | boolean | null | undefined,
  A extends unknown[],
>(selector: (document: WorkspaceDocument, ...args: A) => T, ...args: A): T
export function useCanvasDocument<T, A extends unknown[]>(
  selector: (document: WorkspaceDocument, ...args: A) => T,
  ...args: A
): T {
  const { workspaceId } = useCanvasStoreEntry()
  return useSyncExternalStore(subscribeWorkspaceDocument, () =>
    selector(readWorkspaceDocument(workspaceId) ?? EMPTY_WORKSPACE_DOCUMENT, ...args),
  )
}

export interface CanvasDocumentCommands {
  /**
   * Replaces the Spaces with the recipe's result, computed from the store's Spaces as they are
   * when this runs. A recipe that returns the same array writes nothing. `flush` requests the
   * persistence flush after a write that applied, and none when nothing changed.
   */
  updateSpaces(
    recipe: (spaces: WorkspaceSpaceState[]) => WorkspaceSpaceState[],
    options?: { flush?: boolean },
  ): WorkspaceDocumentCommandResult
  /**
   * Writes the camera as the committed viewport of this canvas's workspace. An equal camera is
   * `unchanged`. `flush` requests the persistence flush after a write that applied, and none for
   * a camera that changed nothing.
   */
  commitViewport(
    viewport: WorkspaceViewport,
    options?: { flush?: boolean },
  ): WorkspaceDocumentCommandResult
  /** Persistence flush without a document write, for state persisted next to the document. */
  requestPersistFlush(): void
  /**
   * Makes a top-level Space of this canvas's workspace the active one, or none for `null` or an
   * id that names no such Space. A write made after a switch still lands in the workspace it was
   * made for.
   */
  setActiveSpace(spaceId: string | null): WorkspaceDocumentCommandResult
  setMinimapVisible(isVisible: boolean): WorkspaceDocumentCommandResult
  /** Appends the record to this canvas's workspace and requests the persistence flush. */
  appendSpaceArchiveRecord(record: SpaceArchiveRecord): WorkspaceDocumentCommandResult
}

/** Document commands of this canvas's workspace; stable until the workspace changes. */
export function useCanvasDocumentCommands(): CanvasDocumentCommands {
  const { workspaceId } = useCanvasStoreEntry()
  return useMemo(
    () => ({
      updateSpaces: (recipe, options) =>
        commitCanvasDocument(
          workspaceId,
          document => {
            const spaces = recipe(document.spaces)
            return spaces === document.spaces ? document : { ...document, spaces }
          },
          options,
        ),
      commitViewport: (viewport, options) => setWorkspaceViewport(workspaceId, viewport, options),
      requestPersistFlush: requestWorkspaceDocumentPersistFlush,
      setActiveSpace: spaceId => setWorkspaceActiveSpace(workspaceId, spaceId),
      setMinimapVisible: isVisible => setWorkspaceMinimapVisible(workspaceId, isVisible),
      appendSpaceArchiveRecord: record => appendWorkspaceSpaceArchiveRecord(workspaceId, record),
    }),
    [workspaceId],
  )
}
