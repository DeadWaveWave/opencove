import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The hooks that carry the document writer of the node store from `WorkspaceCanvasInner` to the
// callers of the push-away (#702, PR 6). The specs that render the whole canvas pin the hand-offs
// to the agent support, the task UI, the interactions and the role UI by behaviour. The three
// below need much more setup, so they are pinned by the source: the shortcut actions take the
// writer as an argument, the explorer and the Providers take the whole node store.
const INNER = 'src/contexts/workspace/presentation/renderer/components/WorkspaceCanvasInner.tsx'
// Inner and the hooks that group its feature calls (S9 PR 5): the wiring rows read them together.
const FEATURE_FILES = [
  'hooks/useCanvasLaunchFeatures.ts',
  'hooks/useCanvasSpaceFeatures.ts',
  'hooks/useCanvasNodeCommandSources.ts',
].map(file => `src/contexts/workspace/presentation/renderer/components/workspaceCanvas/${file}`)
const source = [INNER, ...FEATURE_FILES].map(file => readFileSync(file, 'utf8')).join('\n')

const CANVAS_DIR = 'src/contexts/workspace/presentation/renderer/components/workspaceCanvas/'
const effectsSource = readFileSync(`${CANVAS_DIR}CanvasEffects.tsx`, 'utf8')
const launchSource = readFileSync(`${CANVAS_DIR}hooks/useCanvasLaunchFeatures.ts`, 'utf8')
const commandsSource = readFileSync(`${CANVAS_DIR}hooks/useCanvasCommands.ts`, 'utf8')

function callOf(name: string, text = source): string {
  const start = text.indexOf(`${name}({`)
  expect(start, `${name} is called`).toBeGreaterThan(-1)
  let depth = 0
  for (let index = start + name.length; index < text.length; index += 1) {
    if (text[index] === '(') {
      depth += 1
    } else if (text[index] === ')') {
      depth -= 1
      if (depth === 0) {
        return text.slice(start, index + 1)
      }
    }
  }
  throw new Error(`${name} call is not closed`)
}

function propsOf(component: string): string {
  const start = source.indexOf(`<${component}`)
  expect(start, `${component} is rendered in Inner`).toBeGreaterThan(-1)
  return source.slice(start, source.indexOf('\n    >', start))
}

describe('Inner hands the document writer of its context to the hooks that need it', () => {
  // S7 (PR 8 and 9, Decision 8): the node store returns no writer and no hook takes one as a
  // parameter. Inner neither holds nor passes a writer: every hook takes it from context.
  it('holds no writer and takes none from the node store', () => {
    expect(source).not.toMatch(/\buseCanvasNodeWriter\b/)
    expect(source).not.toMatch(/\b(updateCanvasDocument|setNodes|upsertNode)\b/)
  })

  it('hands the explorer and the Providers no writer', () => {
    expect(callOf('useWorkspaceCanvasSpaceExplorer')).not.toMatch(
      /\b(setNodes|updateCanvasDocument)\b/,
    )
    expect(propsOf('WorkspaceCanvasProviders')).not.toMatch(/\b(setNodes|updateCanvasDocument)\b/)
  })

  // S9 PR 5: the shortcuts run in `CanvasEffects`, which takes their functions from the commands.
  it('passes the shortcut actions no writer', () => {
    expect(callOf('useWorkspaceCanvasShortcutActions', effectsSource)).not.toMatch(
      /\bupdateCanvasDocument\b/,
    )
  })

  // The collapse actions write the nodes and the Spaces in one update and read the document
  // themselves (#702, PR 9).
  it('passes useCanvasCollapseCommands no writer and none of the retired channels', () => {
    const call = callOf('useCanvasCollapseCommands')
    expect(call).not.toMatch(
      /\b(updateCanvasDocument|nodesRef|spacesRef|setNodes|onSpacesChange|onRequestPersistFlush)\b/,
    )
  })

  // The menu actions (arrange, note to task) get the writer from the context and the settings
  // through the reader, so Inner passes neither (S7, PR 4).
  it('passes the menu actions the settings reader and no writer, setting or retired channel', () => {
    const call = callOf('useWorkspaceCanvasNoteToTaskConversion')
    const arrange = callOf('useWorkspaceCanvasArrange')
    expect(call).toMatch(/\breadAgentSettings\b/)
    expect(arrange).toMatch(/\breadAgentSettings\b/)
    expect(arrange).not.toMatch(/\b(updateCanvasDocument|setNodes)\b/)
    expect(call).not.toMatch(
      /\b(updateCanvasDocument|standardWindowSizeBucket|focusNodeTargetZoom|nodesRef|spacesRef|setNodes|onSpacesChange|onRequestPersistFlush)\b/,
    )
  })

  // The agent support reads the launch settings through the reader when a launch starts, and the
  // writer from the context (S7, PR 5). Inner hands it the reader and the terminal calibration,
  // and no writer, no settings object and no geometry computed at render. The runtime integrations
  // get no action ref, no message callback and no writer.
  it('passes the agent support the settings reader and the calibration, and no writer or setting', () => {
    const call = callOf('useWorkspaceCanvasAgentSupport')
    expect(call).toMatch(/\breadAgentSettings\b/)
    expect(call).toMatch(/\breadTerminalDisplayCalibration\b/)
    expect(call).not.toMatch(
      /\b(setNodes|agentSettings|standardWindowSizeBucket|terminalDisplayMetrics|terminalDisplayCalibration)\b/,
    )
  })

  // The last message copy says what it did through the host's callback: without it, it is silent.
  it('hands the last message copy the host message callback', () => {
    expect(callOf('useWorkspaceCanvasAgentLastMessageCopy')).toMatch(/onShowMessage/)
  })

  it('passes the change path no action ref, message callback, writer or nodes', () => {
    expect(callOf('useWorkspaceCanvasApplyNodeChanges')).not.toMatch(
      /\b(actionRefs|onShowMessage|setNodes|nodes)\b/,
    )
  })

  // The task UI takes the writer from the context, and reads the settings and the calibration
  // through their readers when an action starts (S7, PR 7): Inner hands it the two readers, and no
  // writer, no settings object, no geometry computed at render and no action ref. The render
  // values are the tag options of the editor's menu and the window size of a new task.
  it('passes the task UI the readers, and no writer, setting, geometry or action ref', () => {
    const call = callOf('useWorkspaceCanvasTaskUi')
    expect(call).toMatch(/\breadAgentSettings\b/)
    expect(call).toMatch(/\breadTerminalDisplayCalibration\b/)
    const withoutRenderValues = call
      .replace('agentTaskTagOptions: agentSettings.taskTagOptions', '')
      .replace('standardWindowSizeBucket: agentSettings.standardWindowSizeBucket', '')
    expect(withoutRenderValues).not.toMatch(
      /\b(setNodes|updateCanvasDocument|agentSettings|terminalDisplayMetrics|actionRefs)\b/,
    )
  })

  // The agent support and the runtime integrations read the document through their own readers
  // and flush through the document commands (#702, PR 10).
  it.each(['useWorkspaceCanvasAgentSupport', 'useWorkspaceCanvasApplyNodeChanges'])(
    'passes none of the retired channels to %s',
    name => {
      expect(callOf(name)).not.toMatch(
        /\b(nodesRef|spacesRef|onSpacesChange|onRequestPersistFlush)\b/,
      )
    },
  )

  // The task UI and the role UI read the document through their own readers and flush through the
  // document commands or on their writes (#702, PR 11); Inner hands the role UI no canvas state.
  it.each(['useWorkspaceCanvasTaskUi', 'useWorkspaceCanvasRoleActions'])(
    'passes none of the retired channels to %s',
    name => {
      expect(callOf(name)).not.toMatch(
        /\b(nodesRef|spacesRef|onSpacesChange|onRequestPersistFlush)\b/,
      )
    },
  )

  it('does not hand the role actions the canvas state', () => {
    expect(callOf('useWorkspaceCanvasRoleActions')).not.toMatch(/\bcanvasState\b/)
  })

  // The explorer, the filesystem nodes and the document navigation read the document through their
  // own readers and flush on their writes or through the document commands (#702, PR 12). Inner
  // hands them the node store for the writers and no ref or flush callback.
  it('passes none of the retired channels to the explorer', () => {
    expect(callOf('useWorkspaceCanvasSpaceExplorer')).not.toMatch(
      /\b(nodesRef|spacesRef|onSpacesChange|onRequestPersistFlush)\b/,
    )
  })

  // The node store reads the nodes and Spaces it needs through its own reader and flushes on its
  // writes or through the document commands (#702, PR 13). Inner hands it no nodes (S9) and
  // no Spaces ref or flush callback.
  it('passes the node store neither the Spaces ref nor the flush callback', () => {
    expect(callOf('useWorkspaceCanvasNodesStore')).not.toMatch(
      /\b(nodesRef|spacesRef|onSpacesChange|onRequestPersistFlush)\b/,
    )
  })

  // The directory ops write nodes and Spaces in one update through the writer of its context, read
  // the document themselves and flush on their write (#702, PR 14); the node types read through
  // the reader of the canvas store provider, and the shortcut actions take no Spaces.
  it('passes the directory ops no writer and none of the retired channels', () => {
    const call = callOf('useWorkspaceCanvasSpaceDirectoryOps')
    expect(call).not.toMatch(
      /\b(updateCanvasDocument|nodesRef|spacesRef|setNodes|onSpacesChange|onRequestPersistFlush)\b/,
    )
  })

  it('does not hand the node types the canvas state', () => {
    expect(callOf('useWorkspaceCanvasComposedNodeTypes')).not.toMatch(/\bcanvasState\b/)
  })

  it('hands the shortcut actions no Spaces', () => {
    expect(callOf('useWorkspaceCanvasShortcutActions', effectsSource)).not.toMatch(/\bspaces\b/)
  })

  it('names none of the retired channels anywhere, and takes no flush prop', () => {
    expect(source).not.toMatch(/\b(spacesRef|onSpacesChange|onRequestPersistFlush)\b/)
    expect(source).not.toMatch(/\breplaceWorkspaceSpaces\b/)
  })

  it('passes none of the retired channels to the Providers', () => {
    expect(propsOf('WorkspaceCanvasProviders')).not.toMatch(
      /\b(nodesRef|spacesRef|onSpacesChange|onRequestPersistFlush)\b/,
    )
  })

  it('hands the explorer the node creators it uses, not the whole node store', () => {
    const call = callOf('useWorkspaceCanvasSpaceExplorer')
    expect(call).toMatch(/createDocumentNode: nodeStore\.createDocumentNode/)
    expect(call).not.toMatch(/[{,\s]nodeStore[,\s}]/)
  })

  // S9 PR 5: the Providers get the two creators the filesystem and the document navigation use.
  it('hands the Providers the node creators it uses, not the whole node store', () => {
    const props = propsOf('WorkspaceCanvasProviders')
    expect(props).toMatch(/\bcreateDocumentNode=\{nodeStore\.createDocumentNode\}/)
    expect(props).toMatch(/\bcreateFolderNode=\{nodeStore\.createFolderNode\}/)
    expect(props).not.toMatch(/\bnodeStore=/)
  })
})

// The preview of a Space drag is in the `interaction` slice and the flow host reads it there
// (#738, PR 6): the Space drag hook returns only its pointer handler, and Inner keeps no preview.
describe('Inner keeps no Space drag preview', () => {
  it('names neither the preview nor a setter of it', () => {
    expect(source).not.toMatch(/\b(spaceFramePreview|spaceDragFramePreview|setSpaceFramePreview)\b/)
  })

  // The commands pick the pointer handler and nothing else of the Space drag hook's result.
  it('takes only the pointer handler from the Space drag hook', () => {
    expect(commandsSource).toMatch(
      /spaceDrag: Pick<\s*Result<typeof useWorkspaceCanvasSpaceDrag>,\s*'handleSpaceDragHandlePointerDown'\s*>/,
    )
  })
})

// S9 of #647: `CanvasEffects` is the host's later sibling, so its effects run after the host
// subtree's, as Inner's own did; rendered before it, the entry would place the camera before React
// Flow has its pan-zoom instance. Inner subscribes to nothing and renders no document reaction.
describe('Inner composes the host and the effects in the order the camera needs', () => {
  it('renders the effects after the host, and the selection sync before both', () => {
    const sync = source.indexOf('<NodesSelectionActiveSync')
    const host = source.indexOf('<CanvasFlowHost')
    const effects = source.indexOf('<CanvasEffects')
    expect(sync).toBeGreaterThan(-1)
    expect(host).toBeGreaterThan(sync)
    expect(effects).toBeGreaterThan(host)
  })

  it('names no subscription to the document, the selection or the ui slice', () => {
    expect(source).not.toMatch(
      /\b(useCanvasDocument|useCanvasSelection|useCanvasUi|useCanvasInteraction|useStore)\(/,
    )
  })

  // What `CanvasEffects` calls is the owner's function, not a stand-in: a no-op in its place would
  // silence the explorer close, the pty completion's session list or the delete key.
  it('hands CanvasEffects the functions of their owners', () => {
    const start = source.indexOf('<CanvasEffects')
    const props = source.slice(start, source.indexOf('/>', start))
    expect(props).toMatch(/\bexpandNode=\{collapse\.expandNode\}/)
    expect(props).toMatch(/\bfocusSpaceInViewport=\{spacesApi\.focusSpaceInViewport\}/)
    expect(props).toMatch(/\brequestShortcutClose=\{taskUi\.requestShortcutClose\}/)
    expect(props).toMatch(/\brequestNodeDelete=\{taskUi\.requestNodeDelete\}/)
    expect(props).toMatch(/\blistAgentSessions=\{agentSupport\.listAgentSessionsForNode\}/)
    expect(props).toMatch(
      /\babortDragIfGrabbedWindowGone=\{changePath\.abortDragIfGrabbedWindowGone\}/,
    )
    // The explorer's Space is the canvas store's: CanvasEffects subscribes to it (#821 item 4).
    expect(props).not.toMatch(/\bopenExplorerSpaceId\b/)
    expect(props).toMatch(/\bcloseSpaceExplorer=\{explorer\.closeSpaceExplorer\}/)
  })
})

// S9 PR 5 review: the arguments that a swap or a literal would corrupt without any other row
// noticing. The creators of the action bar are the interactions' and the tasks' and Spaces' own;
// the role actions size a new window with the bucket of the settings, not a constant.
describe('Inner and the launch features wire their arguments to their owners', () => {
  it('maps each creator of the action bar to the function of its kind', () => {
    const call = callOf('useWorkspaceCanvasActionBar')

    expect(call).toMatch(/createAgentAtPoint: agentSupport\.launchAgentAtFlowPosition/)
    expect(call).toMatch(/createTerminalAtPoint: interactions\.createTerminalNodeAtFlowPoint/)
    expect(call).toMatch(/createNoteAtPoint: interactions\.createNoteNodeAtFlowPoint/)
    expect(call).toMatch(/createTaskAtPoint: taskUi\.createTaskAtPoint/)
    expect(call).toMatch(/createWebsiteAtPoint: interactions\.createWebsiteNodeAtFlowPoint/)
    expect(call).toMatch(/createSpaceAtPoint: spacesApi\.createEmptySpaceAtPoint/)
    expect(call).toMatch(/createPluginNode: nodeStore\.createPluginNode/)
  })

  it('gives the role actions the window size bucket of the settings', () => {
    const call = callOf('useWorkspaceCanvasRoleActions', launchSource)

    expect(call).toMatch(/\bstandardWindowSizeBucket,/)
    expect(launchSource).toMatch(/const \{ standardWindowSizeBucket \} = agentSettings/)
    expect(call).not.toMatch(/standardWindowSizeBucket: ['"]/)
  })

  it('gives the role actions and the tasks the workspace environment, path and readers', () => {
    for (const name of ['useWorkspaceCanvasRoleActions', 'useWorkspaceCanvasTaskUi']) {
      const call = callOf(name, launchSource)
      expect(call, name).toMatch(/\benvironmentVariables,/)
      expect(call, name).toMatch(/\bworkspacePath,/)
      expect(call, name).toMatch(/\breadAgentSettings,/)
    }
  })
})
