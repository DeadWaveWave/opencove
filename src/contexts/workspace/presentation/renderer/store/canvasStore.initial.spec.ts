import { describe, expect, it } from 'vitest'
import { createCanvasStore } from './canvasStore'

// The initial `ui` state is pinned exactly: a field added without a decision about its lifetime
// (reset per workspace, carried over, or owned by the session) fails here. It was in
// `canvasStore.spec.ts`, which has no room left (#821 item 4).
const CLOSED_AND_EMPTY = {
  contextMenu: null,
  spaceActionMenu: null,
  spaceRename: null,
  spaceTargetMountPicker: null,
  taskEditor: null,
  roleCreator: null,
  nodeDeleteConfirmation: null,
  spaceNavigationAnchorId: null,
  pendingNodeFocusId: null,
  explorerSpaceId: null,
  quickPreview: null,
  explorerClipboard: null,
  worktreeMismatchDrop: null,
  collapseUndo: new Map(),
  detectedInputMode: 'mouse',
  wheelGestureCaptureActive: false,
}

describe('canvas store, initial ui state', () => {
  it('starts with every menu, dialog, rename and feature state closed or empty', () => {
    const { api } = createCanvasStore()

    expect(api.getState().ui).toEqual(CLOSED_AND_EMPTY)
    expect(api.getInitialState().ui).toEqual(CLOSED_AND_EMPTY)
  })
})
