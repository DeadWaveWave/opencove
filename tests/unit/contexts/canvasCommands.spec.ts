import { readFileSync } from 'node:fs'
import ts from 'typescript6'
import { describe, expect, it } from 'vitest'

// S9 of #647, Decision 3 (PR 5): the view's props are render values and the handlers of React Flow
// and of the DOM; every action of the chrome is a command read from context. The type is read from
// its source, so a field that comes back (a callback prop, a pass-through of a hook's function)
// fails here, whatever its type is called.

const CANVAS_DIR = 'src/contexts/workspace/presentation/renderer/components/workspaceCanvas/'

/** The fields of an interface of a source file: name and the text of its type. */
function interfaceFields(file: string, name: string): Array<{ name: string; type: string }> {
  const text = readFileSync(file, 'utf8')
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const declaration = source.statements.find(
    (statement): statement is ts.InterfaceDeclaration =>
      ts.isInterfaceDeclaration(statement) && statement.name.text === name,
  )
  if (!declaration) {
    throw new Error(`${name} is not declared in ${file}`)
  }
  return declaration.members.flatMap(member => {
    if (!ts.isPropertySignature(member) || !ts.isIdentifier(member.name) || !member.type) {
      return []
    }
    return [{ name: member.name.text, type: member.type.getText(source) }]
  })
}

// The functions the view still takes are the handlers its elements are given: React Flow's, and
// those of the root element (pointer, wheel, click, paste, drag and drop).
const HANDLER_FIELDS = [
  'handleCanvasDoubleClickCapture',
  'handleCanvasDragOver',
  'handleCanvasDrop',
  'handleCanvasPaste',
  'handleCanvasPointerDownCapture',
  'handleCanvasPointerMoveCapture',
  'handleCanvasPointerUpCapture',
  'handleCanvasWheelCapture',
  'onCanvasClick',
  'onNodeClick',
  'onNodeContextMenu',
  'onNodeDragStart',
  'onNodeDragStop',
  'onNodesChange',
  'onPaneClick',
  'onPaneContextMenu',
  'onSelectionContextMenu',
  'onSelectionDragStart',
  'onSelectionDragStop',
]

const VALUE_FIELDS = [
  'agentSettings',
  'canvasRef',
  'edges',
  'explorerClipboard',
  'isCanvasWheelGestureCaptureActive',
  'isTrackpadCanvasMode',
  'nodeTypes',
  'nodes',
  'openExplorerSpaceId',
  'quickPreview',
  'resolvedCanvasInputMode',
  'selectedNodeCount',
  'spaceFramePreview',
  'spaceVisuals',
  'spaceWorktreeMismatchDropWarning',
  'spaceWorktreeOperations',
  'spaces',
  'taskTagOptions',
  'useManualCanvasWheelGestures',
  'workspaceId',
  'workspacePath',
  'worktreesRoot',
]

const isFunctionType = (type: string): boolean =>
  type.includes('=>') ||
  /Handler</.test(type) ||
  /^OnNodesChange</.test(type) ||
  /^\(.*\)\s*=>/.test(type)

describe('the props of the canvas view', () => {
  const fields = interfaceFields(
    `${CANVAS_DIR}WorkspaceCanvasView.types.ts`,
    'WorkspaceCanvasViewProps',
  )

  it('are at most 45 fields', () => {
    expect(fields.length).toBeLessThanOrEqual(45)
  })

  it('are exactly the render values and the handlers of React Flow and of the DOM', () => {
    expect(fields.map(field => field.name).sort()).toEqual(
      [...VALUE_FIELDS, ...HANDLER_FIELDS].sort(),
    )
  })

  it('have no function field but the handlers', () => {
    const functions = fields.filter(field => isFunctionType(field.type)).map(field => field.name)

    expect(functions.sort()).toEqual([...HANDLER_FIELDS].sort())
  })
})
