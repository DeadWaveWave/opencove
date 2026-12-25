import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useComposedCanvasCommands } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useCanvasCommands'
import { openQuickMenuSettings } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/openQuickMenuSettings'
import { CanvasStoreTestProvider } from '../../support/canvasStoreTestHarness'

// S9 of #647, PR 5: every command of the canvas is the function of the source member that the table
// names. The identity spec pins identity and the leaf specs pin which command a gesture calls, so a
// command bound to a sibling's function of the same type (arrange `all` and `canvas`, the two
// drop-warning buttons) type-checks, keeps its identity and is wrong; this table pins the binding.
// `selection.setLabelColorOverride` is made by the composition (`canvasCommands.selection.spec.tsx`).

// [family, command, source group, member of the group]
const TABLE: Array<[string, string, string, string]> = [
  ['create', 'atViewportCenter', 'actionBar', 'createNodeAtViewportCenter'],
  ['create', 'atPoint', 'actionBar', 'createNodeAtPoint'],
  ['create', 'clearTransientUi', 'actionBar', 'clearActionBarTransientUi'],
  ['create', 'resolveDropTargetLabel', 'actionBar', 'resolveDropTargetLabel'],
  ['create', 'terminalFromMenu', 'interactions', 'createTerminalNode'],
  ['create', 'noteFromMenu', 'interactions', 'createNoteNodeFromContextMenu'],
  ['create', 'websiteFromMenu', 'interactions', 'createWebsiteNodeFromContextMenu'],
  ['create', 'pluginFromMenu', '$root', 'createPluginNodeFromContextMenu'],
  ['create', 'taskFromMenu', 'taskUi', 'createTaskFromContextMenu'],
  ['create', 'runQuickCommand', 'interactions', 'runQuickCommand'],
  ['create', 'insertQuickPhrase', 'interactions', 'insertQuickPhrase'],
  ['create', 'createNodeForSession', 'nodeStore', 'createNodeForSession'],
  ['create', 'createNoteNode', 'nodeStore', 'createNoteNode'],
  ['agents', 'openLauncher', 'agentSupport', 'openAgentLauncher'],
  ['agents', 'openLauncherForProvider', 'agentSupport', 'openAgentLauncherForProvider'],
  ['agents', 'launchAtFlowPosition', 'agentSupport', 'launchAgentAtFlowPosition'],
  ['roles', 'openCreator', 'roleActions', 'openRoleCreator'],
  ['roles', 'runFromMenu', 'roleActions', 'runProjectRoleFromContextMenu'],
  ['roles', 'openEditor', 'roleActions', 'openRoleEditor'],
  ['roles', 'deleteRole', 'roleActions', 'deleteProjectRole'],
  ['roles', 'closeCreator', 'roleActions', 'closeRoleCreator'],
  ['roles', 'create', 'roleActions', 'createRole'],
  ['roles', 'createFromTemplate', 'roleActions', 'createRoleFromTemplate'],
  ['arrange', 'all', 'arrange', 'arrangeAll'],
  ['arrange', 'canvas', 'arrange', 'arrangeCanvas'],
  ['arrange', 'inSpace', 'arrange', 'arrangeInSpace'],
  ['arrange', 'selection', 'arrange', 'arrangeSelection'],
  ['arrange', 'setPreserveSizes', 'shell', 'onChangePreserveWindowSizesOnArrange'],
  ['spaces', 'createFromSelection', 'spacesApi', 'createSpaceFromSelectedNodes'],
  ['spaces', 'createFromDirectory', 'spacesApi', 'createSpaceFromNodeDirectory'],
  ['spaces', 'createChild', 'spacesApi', 'createChildSpaceInParent'],
  ['spaces', 'createEmptyAtPoint', 'spacesApi', 'createEmptySpaceAtPoint'],
  ['spaces', 'confirmMountPicker', 'spacesApi', 'confirmSpaceTargetMountPicker'],
  ['spaces', 'cancelMountPicker', 'spacesApi', 'cancelSpaceTargetMountPicker'],
  ['spaces', 'activate', 'spacesApi', 'activateSpace'],
  ['spaces', 'activateAll', 'spacesApi', 'activateAllSpaces'],
  ['spaces', 'setActiveFromNavigation', 'spacesApi', 'setActiveSpaceIdFromNodeNavigation'],
  ['spaces', 'commitRename', 'spacesApi', 'commitSpaceRename'],
  ['spaces', 'startRename', 'spacesApi', 'startSpaceRename'],
  ['spaces', 'focusInViewport', 'spacesApi', 'focusSpaceInViewport'],
  ['spaces', 'setLabelColor', 'spacesApi', 'setSpaceLabelColor'],
  ['spaces', 'dragHandlePointerDown', 'spaceDrag', 'handleSpaceDragHandlePointerDown'],
  ['spaces', 'openActionMenu', 'spaceUi', 'openSpaceActionMenu'],
  ['spaces', 'copyPath', 'spaceUi', 'copySpacePath'],
  ['spaces', 'openPath', 'spaceUi', 'openSpacePath'],
  ['spaces', 'openContextMenu', 'shell', 'onOpenSpaceContextMenu'],
  ['worktrees', 'openCreate', 'spaceUi', 'openSpaceCreateWorktree'],
  ['worktrees', 'openArchive', 'spaceUi', 'openSpaceArchive'],
  ['worktrees', 'close', 'spaceUi', 'closeSpaceWorktree'],
  ['worktrees', 'setPhase', 'spaceUi', 'setSpaceWorktreeOperationPhase'],
  ['worktrees', 'updateDirectory', 'directoryOps', 'updateSpaceDirectory'],
  ['worktrees', 'getBlockingNodes', 'directoryOps', 'getSpaceBlockingNodes'],
  ['worktrees', 'closeNodes', 'directoryOps', 'closeNodesById'],
  ['explorer', 'toggle', 'explorer', 'toggleSpaceExplorer'],
  ['explorer', 'close', 'explorer', 'closeSpaceExplorer'],
  ['explorer', 'setClipboard', 'explorer', 'setExplorerClipboard'],
  ['explorer', 'findBlockingOpenDocument', 'explorer', 'findBlockingOpenDocument'],
  ['explorer', 'preview', 'explorer', 'previewFileInSpace'],
  ['explorer', 'open', 'explorer', 'openFileInSpace'],
  ['explorer', 'dismissQuickPreview', 'explorer', 'dismissQuickPreview'],
  ['explorer', 'materializeQuickPreview', 'explorer', 'materializeQuickPreview'],
  ['explorer', 'beginQuickPreviewDrag', 'explorer', 'beginQuickPreviewDrag'],
  ['camera', 'zoomToFit', 'camera', 'zoomToFit'],
  ['camera', 'zoomToWindow', 'camera', 'zoomToWindow'],
  ['camera', 'zoomToSelection', 'camera', 'zoomToSelection'],
  ['camera', 'back', 'camera', 'back'],
  ['camera', 'forward', 'camera', 'forward'],
  ['selection', 'clear', 'interactions', 'clearNodeSelection'],
  ['selection', 'toggleWindow', 'interactions', 'toggleNodeSelection'],
  ['selection', 'convertSelectedNote', 'noteToTask', 'convertSelectedNoteToTask'],
  ['tasks', 'closeEditor', 'taskUi', 'closeTaskEditor'],
  ['tasks', 'generateEditorTitle', 'taskUi', 'generateTaskEditorTitle'],
  ['tasks', 'saveEdits', 'taskUi', 'saveTaskEdits'],
  ['tasks', 'confirmDelete', 'taskUi', 'confirmNodeDelete'],
  ['drops', 'cancelWorktreeMismatch', 'ownership', 'cancelSpaceWorktreeMismatchDropWarning'],
  ['drops', 'continueWorktreeMismatch', 'ownership', 'continueSpaceWorktreeMismatchDropWarning'],
  ['shell', 'showMessage', 'shell', 'onShowMessage'],
]

function makeSources() {
  const cache = new Map<string, ReturnType<typeof vi.fn>>()
  const fn = (key: string) => {
    if (!cache.has(key)) {
      cache.set(key, vi.fn())
    }
    return cache.get(key)!
  }
  // A group answers every member with its own recorder, so the table names the member it expects.
  const group = (name: string) =>
    new Proxy({}, { get: (_target, member: string) => fn(`${name}.${member}`) })
  const sources: Record<string, unknown> = {
    // The one family that is a source as it stands.
    camera: {},
    createPluginNodeFromContextMenu: fn('$root.createPluginNodeFromContextMenu'),
  }
  for (const [, , name] of TABLE) {
    if (name !== '$root') {
      sources[name] = group(name)
    }
  }
  return { sources, fn }
}

describe('the canvas commands are the functions of their sources', () => {
  it.each(TABLE)('%s.%s is %s.%s', (family, command, group, member) => {
    const { sources, fn } = makeSources()
    const { result } = renderHook(() => useComposedCanvasCommands(sources as never), {
      wrapper: CanvasStoreTestProvider,
    })
    const commands = result.current as unknown as Record<string, Record<string, unknown>>

    expect(commands[family][command]).toBe(fn(`${group}.${member}`))
  })

  it('covers every command of every family but the three made by the composition', () => {
    const { sources } = makeSources()
    const { result } = renderHook(() => useComposedCanvasCommands(sources as never), {
      wrapper: CanvasStoreTestProvider,
    })
    const commands = result.current as unknown as Record<string, Record<string, unknown>>
    const actual = Object.entries(commands).flatMap(([family, members]) =>
      Object.keys(members).map(command => `${family}.${command}`),
    )
    const listed = new Set(TABLE.map(([family, command]) => `${family}.${command}`))

    expect(actual.filter(name => !listed.has(name)).sort()).toEqual([
      'create.openQuickMenuSettings',
      'selection.requestClose',
      'selection.setLabelColorOverride',
    ])
  })

  it('passes the camera commands on as they are', () => {
    const { sources } = makeSources()
    const { result } = renderHook(() => useComposedCanvasCommands(sources as never), {
      wrapper: CanvasStoreTestProvider,
    })

    expect(result.current.camera).toBe(sources.camera)
  })

  it('binds create.openQuickMenuSettings to the module function', () => {
    const { sources } = makeSources()
    const { result } = renderHook(() => useComposedCanvasCommands(sources as never), {
      wrapper: CanvasStoreTestProvider,
    })

    expect(result.current.create.openQuickMenuSettings).toBe(openQuickMenuSettings)
  })
})
