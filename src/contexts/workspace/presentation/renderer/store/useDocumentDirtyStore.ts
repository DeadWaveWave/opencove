import { useEffect } from 'react'
import { create } from 'zustand'

/**
 * Which open document windows hold unsaved edits, by node id. The document window owns the truth
 * (its draft differs from what it last saved or loaded); this is a read-only projection for the
 * collapsed card, published only when the flag flips, so typing never notifies the canvas.
 * Runtime only: never persisted or synced. A node's entry leaves with its window.
 */
type DocumentDirtyState = {
  dirtyNodeIds: Readonly<Record<string, true>>
  setDirty: (nodeId: string, dirty: boolean) => void
}

export const useDocumentDirtyStore = create<DocumentDirtyState>(set => ({
  dirtyNodeIds: {},
  setDirty: (nodeId, dirty) =>
    set(state => {
      if ((state.dirtyNodeIds[nodeId] === true) === dirty) {
        return state
      }
      const dirtyNodeIds = { ...state.dirtyNodeIds }
      if (dirty) {
        dirtyNodeIds[nodeId] = true
      } else {
        delete dirtyNodeIds[nodeId]
      }
      return { dirtyNodeIds }
    }),
}))

/** Publishes a document window's unsaved flag while it is mounted, and clears it on unmount. */
export function usePublishDocumentDirty(nodeId: string, dirty: boolean): void {
  const setDirty = useDocumentDirtyStore(state => state.setDirty)
  useEffect(() => {
    setDirty(nodeId, dirty)
  }, [dirty, nodeId, setDirty])
  useEffect(() => () => setDirty(nodeId, false), [nodeId, setDirty])
}

export function useDocumentDirty(nodeId: string): boolean {
  return useDocumentDirtyStore(state => state.dirtyNodeIds[nodeId] === true)
}
