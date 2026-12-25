import React from 'react'
import type { ReactNode } from 'react'
import { vi, type Mock } from 'vitest'
import { CanvasCommandsContext } from '../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/canvasCommands.context'
import type { CanvasCommands } from '../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/canvasCommands'

// The canvas commands of a leaf spec (S9 of #647, PR 5): the chrome of the canvas (menus, windows,
// action bar, top overlays, the Space overlay) reads its actions from `useCanvasCommands()`, so a
// spec for one of those leaves renders it inside `CanvasCommandsProvider` with `vi.fn()` commands
// and asserts on the calls, as the specs did on props before.

// Every member of every family. The type below fails to compile when a member is missing here.
const MEMBERS = {
  create: [
    'atViewportCenter',
    'atPoint',
    'clearTransientUi',
    'resolveDropTargetLabel',
    'terminalFromMenu',
    'noteFromMenu',
    'websiteFromMenu',
    'pluginFromMenu',
    'taskFromMenu',
    'runQuickCommand',
    'insertQuickPhrase',
    'openQuickMenuSettings',
    'createNodeForSession',
    'createNoteNode',
  ],
  agents: ['openLauncher', 'openLauncherForProvider', 'launchAtFlowPosition'],
  roles: [
    'openCreator',
    'runFromMenu',
    'openEditor',
    'deleteRole',
    'closeCreator',
    'create',
    'createFromTemplate',
  ],
  arrange: ['all', 'canvas', 'inSpace', 'selection', 'setPreserveSizes'],
  spaces: [
    'createFromSelection',
    'createFromDirectory',
    'createChild',
    'createEmptyAtPoint',
    'confirmMountPicker',
    'cancelMountPicker',
    'activate',
    'activateAll',
    'setActiveFromNavigation',
    'commitRename',
    'startRename',
    'focusInViewport',
    'setLabelColor',
    'dragHandlePointerDown',
    'openActionMenu',
    'copyPath',
    'openPath',
    'openContextMenu',
  ],
  worktrees: [
    'openCreate',
    'openArchive',
    'close',
    'setPhase',
    'updateDirectory',
    'getBlockingNodes',
    'closeNodes',
  ],
  explorer: [
    'toggle',
    'close',
    'setClipboard',
    'findBlockingOpenDocument',
    'preview',
    'open',
    'dismissQuickPreview',
    'materializeQuickPreview',
    'beginQuickPreviewDrag',
  ],
  selection: [
    'clear',
    'toggleWindow',
    'convertSelectedNote',
    'setLabelColorOverride',
    'requestClose',
  ],
  tasks: ['closeEditor', 'generateEditorTitle', 'saveEdits', 'confirmDelete'],
  drops: ['cancelWorktreeMismatch', 'continueWorktreeMismatch'],
  camera: ['zoomToFit', 'zoomToWindow', 'zoomToSelection', 'back', 'forward'],
} as const satisfies {
  [Family in Exclude<keyof CanvasCommands, 'shell'>]: readonly (keyof CanvasCommands[Family])[]
}

type AllListed = {
  [Family in keyof typeof MEMBERS]: Exclude<
    keyof CanvasCommands[Family],
    (typeof MEMBERS)[Family][number]
  >
}
// Compiles only while no family has a member that `MEMBERS` leaves out.
const NOTHING_MISSING: { [Family in keyof AllListed]: never } = {} as {
  [Family in keyof AllListed]: AllListed[Family]
}
void NOTHING_MISSING

export type CanvasCommandsStub = {
  [Family in keyof typeof MEMBERS]: {
    [Member in (typeof MEMBERS)[Family][number]]: Mock
  }
} & { shell: { showMessage: Mock } }

export type CanvasCommandsOverrides = {
  [Family in keyof CanvasCommandsStub]?: Partial<CanvasCommandsStub[Family]>
}

/** Every command a `vi.fn()` that returns `undefined`; `overrides` replaces single members. */
export function createCanvasCommandsStub(
  overrides: CanvasCommandsOverrides = {},
): CanvasCommandsStub {
  const stub: Record<string, Record<string, Mock>> = {}
  for (const [family, members] of Object.entries(MEMBERS)) {
    stub[family] = Object.fromEntries(members.map(member => [member, vi.fn()]))
  }
  stub.shell = { showMessage: vi.fn() }
  for (const [family, replaced] of Object.entries(overrides)) {
    Object.assign(stub[family], replaced)
  }
  return stub as CanvasCommandsStub
}

/** Provides `commands` to the leaves under it. */
export function CanvasCommandsProvider({
  commands,
  children,
}: {
  commands: CanvasCommandsStub
  children: ReactNode
}): React.JSX.Element {
  return (
    <CanvasCommandsContext value={commands as unknown as CanvasCommands}>
      {children}
    </CanvasCommandsContext>
  )
}
