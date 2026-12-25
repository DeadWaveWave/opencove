import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import ts from 'typescript6'
import { describe, expect, it } from 'vitest'

const CANVAS_DIR = 'src/contexts/workspace/presentation/renderer/components/workspaceCanvas/'
const SPACE_OVERLAY = 'view/WorkspaceSpaceRegionsOverlay.tsx'
const REMOVED_NAMES = [
  'selectedSpaceIdsRef',
  'dragSelectedSpaceIdsRef',
  'setSelectedSpaceIds',
  'setSortedSelectedSpaceIds',
  'selectedNodeIdsRef',
  'setSelectedNodeIds',
]
const DRAFT_OVERLAY = 'view/WorkspaceSelectionDraftOverlay.tsx'
const CANVAS_MENUS = 'view/WorkspaceCanvasMenus.tsx'
const SELECTION_SYNC = 'view/NodesSelectionActiveSync.tsx'
const CANVAS_EFFECTS = 'CanvasEffects.tsx'
const COLLAPSE_PROVIDER = 'collapse/WorkspaceCollapseProvider.tsx'
const NAVIGATOR = 'view/WorkspaceCanvasNavigator.tsx'
const DOCUMENT_NAVIGATION = 'hooks/useWorkspaceDocumentNavigation.ts'
const NODE_TYPES = 'nodeTypes.tsx'
const TASK_NODE_TYPE = 'nodeTypes.task.tsx'
const FLOW_HOST = 'CanvasFlowHost.tsx'
const SNAP_GUIDES_OVERLAY = 'view/WorkspaceSnapGuidesOverlay.tsx'
const STORE_DIR = 'src/contexts/workspace/presentation/renderer/store/'
const STORE_CONTEXT = `${STORE_DIR}canvasStoreContext.tsx`
const HOOKS_DIR = 'src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/'

// Decision 7 of #685: only leaf components subscribe to the canvas `ui` slice. Hooks called by
// WorkspaceCanvasInner read it at call time (`useReadCanvasUi`) and write through commands.
describe('canvas UI subscriptions', () => {
  it('no hook under workspaceCanvas/hooks calls useCanvasUi', () => {
    const files = execFileSync('git', ['ls-files', HOOKS_DIR], { encoding: 'utf8' })
      .split('\n')
      .filter(file => /\.tsx?$/.test(file) && !/\.spec\./.test(file))
    expect(files.length).toBeGreaterThan(20)

    const offenders = files.filter(file => /\buseCanvasUi\(/.test(readFileSync(file, 'utf8')))

    expect(offenders).toEqual([])
  })

  // Decision 5 of #692, as S9 of #647 leaves it: the leaves that render a selection value subscribe
  // to the `selection` slice. They are the flow host (the node ids and the drag-surface mode, for
  // the decoration), the selection sync (the count), the menus (the one selected window), the Space
  // overlay and the Space cards (the Space ids), the selection bar (both ids), the view (the mode, and
  // whether a Space is selected)
  // and the terminal viewport state. Scans every tracked source file, so a subscription in
  // WorkspaceCanvasInner, in a hook or anywhere else fails.
  it('useCanvasSelection is called only by the host, the effects (the selected ids, for the retain), the selection sync, the menus, the Space overlay, the Space cards, the selection bar, the view and the terminal viewport state', () => {
    const files = execFileSync('git', ['ls-files', 'src'], { encoding: 'utf8' })
      .split('\n')
      .filter(file => /\.tsx?$/.test(file) && !/\.(spec|test)\./.test(file))
    expect(files.length).toBeGreaterThan(1000)

    const callers = files.filter(file => /\buseCanvasSelection\(/.test(readFileSync(file, 'utf8')))

    expect(callers.sort()).toEqual(
      [
        `${CANVAS_DIR}${FLOW_HOST}`,
        `${CANVAS_DIR}${CANVAS_EFFECTS}`,
        `${CANVAS_DIR}${SELECTION_SYNC}`,
        `${CANVAS_DIR}${CANVAS_MENUS}`,
        `${CANVAS_DIR}${SPACE_OVERLAY}`,
        `${CANVAS_DIR}glance/WorkspaceSpaceCards.tsx`,
        `${CANVAS_DIR}view/WorkspaceSelectionBar.tsx`,
        `${CANVAS_DIR}WorkspaceCanvasView.tsx`,
        'src/contexts/workspace/presentation/renderer/components/terminalNode/useTerminalViewportState.ts',
      ].sort(),
    )
  })

  // The host decorates the nodes with the selection: it needs the node ids and the mode, and a
  // subscription to anything else (the Space ids, the whole slice) would render it for a Space
  // selection.
  it('the flow host subscribes only to the selected node ids and the drag-surface mode', () => {
    const source = readFileSync(`${CANVAS_DIR}${FLOW_HOST}`, 'utf8')

    expect(source.match(/\buseCanvasSelection\(/g)).toHaveLength(2)
    expect(source.match(/\buseCanvasSelection\(selectNodeIds\)/g)).toHaveLength(1)
    expect(source.match(/\buseCanvasSelection\(selectDragSurfaceMode\)/g)).toHaveLength(1)
  })

  it('no tracked source file under src names the removed selection refs and setters', () => {
    const files = execFileSync('git', ['ls-files', 'src'], { encoding: 'utf8' })
      .split('\n')
      .filter(file => /\.(ts|tsx|mjs|css)$/.test(file))
    expect(files.length).toBeGreaterThan(500)

    const names = new RegExp(`\\b(${REMOVED_NAMES.join('|')})\\b`)
    const offenders = files.filter(file => names.test(readFileSync(file, 'utf8')))

    expect(offenders).toEqual([])
  })
})

function trackedSourceFiles(): string[] {
  const files = execFileSync('git', ['ls-files', 'src'], { encoding: 'utf8' })
    .split('\n')
    .filter(file => /\.tsx?$/.test(file) && !/\.(spec|test)\./.test(file))
  expect(files.length).toBeGreaterThan(1000)
  return files
}

function parse(source: string, fileName: string): ts.SourceFile {
  return ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
}

function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node)
  ts.forEachChild(node, child => walk(child, visit))
}

/**
 * The value exports of a module: functions, classes, variables and `export { }` names, each once
 * (an overloaded function is one export).
 */
function valueExports(file: ts.SourceFile): string[] {
  const names: string[] = []
  for (const statement of file.statements) {
    const exported = ts.canHaveModifiers(statement)
      ? ts.getModifiers(statement)?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)
      : false
    if (
      exported &&
      (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
      statement.name
    ) {
      names.push(statement.name.text)
    }
    if (exported && ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) {
          names.push(declaration.name.text)
        }
      }
    }
    if (
      ts.isExportDeclaration(statement) &&
      !statement.isTypeOnly &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause)
    ) {
      for (const element of statement.exportClause.elements) {
        if (!element.isTypeOnly) {
          names.push(element.name.text)
        }
      }
    }
  }
  return [...new Set(names)].sort()
}

// What a selector may be built of: reads, comparisons and primitives. An allow-list: a deny-list
// lets tagged templates, JSX, class expressions and regular expressions through.
const SELECTOR_NODE_KINDS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.Identifier,
  ts.SyntaxKind.PropertyAccessExpression,
  ts.SyntaxKind.ParenthesizedExpression,
  ts.SyntaxKind.BinaryExpression,
  ts.SyntaxKind.PrefixUnaryExpression,
  ts.SyntaxKind.ConditionalExpression,
  ts.SyntaxKind.AsExpression,
  ts.SyntaxKind.NonNullExpression,
  ts.SyntaxKind.NullKeyword,
  ts.SyntaxKind.TrueKeyword,
  ts.SyntaxKind.FalseKeyword,
  ts.SyntaxKind.NumericLiteral,
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.QuestionDotToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.QuestionQuestionToken,
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.ExclamationToken,
  ts.SyntaxKind.QuestionToken,
  ts.SyntaxKind.ColonToken,
  ts.SyntaxKind.TypeReference,
  ts.SyntaxKind.UnknownKeyword,
])

/**
 * The violations of the selector contract in `source`: every call of `useCanvasInteraction` (under
 * any local name) passes an identifier that is the one binding of its name in the file, a
 * module-scope `const` arrow function whose parameters have no default and whose body is built
 * only of reads, comparisons and primitives (`SELECTOR_NODE_KINDS`). An inline function
 * re-subscribes on every render; a body that allocates renders its subscriber on every
 * notification, and loops when the selector is inline or the subscription is `useStore`.
 */
function selectorViolations(
  source: string,
  fileName = 'source.tsx',
  hookName = 'useCanvasInteraction',
): string[] {
  const file = parse(source, fileName)
  const localNames = new Set<string>()
  // Names a parameterised selector of the document may call: an import or a module-scope function
  // declaration. Only the parameterised overload of `useCanvasDocument` demands a primitive result by
  // type; a selector without inputs may return an object, so a call there could allocate per read.
  const callableNames = new Set<string>()
  const bindings = new Map<string, ts.Node[]>()
  const violations: string[] = []
  const where = (node: ts.Node) =>
    `${fileName}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`
  walk(file, node => {
    if (ts.isImportSpecifier(node) && (node.propertyName ?? node.name).text === hookName) {
      localNames.add(node.name.text)
    }
    if (
      (ts.isVariableDeclaration(node) ||
        ts.isParameter(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isClassDeclaration(node)) &&
      node.name &&
      ts.isIdentifier(node.name)
    ) {
      bindings.set(node.name.text, [...(bindings.get(node.name.text) ?? []), node])
    }
    if (ts.isImportSpecifier(node)) {
      callableNames.add(node.name.text)
    }
    if (ts.isFunctionDeclaration(node) && node.name && node.parent === file) {
      callableNames.add(node.name.text)
    }
    if (ts.isPropertyAccessExpression(node) && node.name.text === hookName) {
      violations.push(`${where(node)}: the hook is reached through a namespace`)
    }
  })

  walk(file, node => {
    if (
      !ts.isCallExpression(node) ||
      !ts.isIdentifier(node.expression) ||
      !localNames.has(node.expression.text)
    ) {
      return
    }
    const argument = node.arguments[0]
    const declarations =
      argument && ts.isIdentifier(argument) ? (bindings.get(argument.text) ?? []) : []
    const declaration = declarations[0]
    if (
      declarations.length !== 1 ||
      !ts.isVariableDeclaration(declaration) ||
      !ts.isVariableStatement(declaration.parent.parent) ||
      declaration.parent.parent.parent !== file ||
      !(declaration.parent.flags & ts.NodeFlags.Const) ||
      !declaration.initializer ||
      !ts.isArrowFunction(declaration.initializer)
    ) {
      violations.push(
        `${where(node)}: the selector is not the one module-scope const arrow of its name`,
      )
      return
    }
    const arrow = declaration.initializer
    if (arrow.parameters.some(parameter => parameter.initializer)) {
      violations.push(`${where(node)}: a parameter default allocates`)
    }
    // The inputs of a parameterised selector are passed as plain names or reads, never built.
    for (const extra of node.arguments.slice(1)) {
      if (!ts.isIdentifier(extra) && !ts.isPropertyAccessExpression(extra)) {
        violations.push(`${where(node)}: ${ts.SyntaxKind[extra.kind]} as an input of the selector`)
      }
    }
    walk(arrow.body, child => {
      if (
        hookName === 'useCanvasDocument' &&
        node.arguments.length > 1 &&
        ts.isCallExpression(child) &&
        ts.isIdentifier(child.expression) &&
        callableNames.has(child.expression.text)
      ) {
        return
      }
      if (!SELECTOR_NODE_KINDS.has(child.kind)) {
        violations.push(`${where(node)}: ${ts.SyntaxKind[child.kind]} in the selector`)
      }
    })
  })
  return violations
}

const SUBSCRIBERS = [FLOW_HOST, SNAP_GUIDES_OVERLAY, DRAFT_OVERLAY, CANVAS_MENUS].map(
  file => `${CANVAS_DIR}${file}`,
)

// Decision 2 of #738: the subscribers of the `interaction` slice are leaves, and the host. They are
// the flow host (the live nodes and the node-drag preview), the snap guides overlay, the marquee
// rectangle and the context menu's snapping toggle. Hooks and WorkspaceCanvasInner read the slice
// at call time (`useReadCanvasInteraction`). The rules are by symbol, not by import text.
describe('canvas interaction subscriptions', () => {
  // Any mention of the hook outside its definition and the four subscribers: an aliased import, a
  // namespace call (`context.useCanvasInteraction(`), a re-export from a barrel.
  it('names useCanvasInteraction only in the store context and the four subscribers', () => {
    const mentioning = trackedSourceFiles().filter(file => {
      const text = readFileSync(file, 'utf8')
      // An identifier is in the tree only where its name is in the text, so parse only those files:
      // the result is the same, and the check no longer parses the whole tree against the timeout.
      if (!text.includes('useCanvasInteraction')) {
        return false
      }
      let found = false
      walk(parse(text, file), node => {
        if (ts.isIdentifier(node) && node.text === 'useCanvasInteraction') {
          found = true
        }
      })
      return found
    })

    expect(mentioning.sort()).toEqual([STORE_CONTEXT, ...SUBSCRIBERS].sort())
  })

  // A subscriber may not hand its subscription to someone else through an exported hook.
  it('the four subscribers export no hook', () => {
    const hooks = SUBSCRIBERS.flatMap(file =>
      valueExports(parse(readFileSync(file, 'utf8'), file))
        .filter(name => /^use[A-Z]/.test(name))
        .map(name => `${file}:${name}`),
    )

    expect(hooks).toEqual([])
  })

  // The store's api never leaves the context: a getter for it would let any file subscribe with
  // zustand's `useStore` (sync priority) or `api.subscribe`, and no text check would see it.
  it('the store context exports exactly its provider, readers, commands and subscriber hooks', () => {
    expect(valueExports(parse(readFileSync(STORE_CONTEXT, 'utf8'), STORE_CONTEXT))).toEqual(
      [
        'CanvasStoreProvider',
        'useCanvasDocument',
        'useCanvasDocumentCommands',
        'useCanvasInteraction',
        'useCanvasInteractionCommands',
        'useCanvasSelection',
        'useCanvasSelectionCommands',
        'useCanvasShown',
        'useCanvasUi',
        'useCanvasUiCommands',
        'useCanvasWorkspaceId',
        'useCanvasWorktreeOperationCommands',
        'useCanvasWorktreeOperations',
        'useReadCanvasDocument',
        'useReadCanvasInteraction',
        'useReadCanvasSelection',
        'useReadCanvasUi',
        'useReadCanvasWorktreeOperationsForTests',
      ].sort(),
    )
  })

  // PR 6: the host reads both frame previews in one selector, `spaceDragFramePreview ??
  // nodeDragFramePreview`, which the contract above accepts: two subscriptions would render the
  // host twice for a frame that changes both.
  it('the flow host subscribes to the live nodes and to one selector for both previews', () => {
    const source = readFileSync(`${CANVAS_DIR}${FLOW_HOST}`, 'utf8')

    expect(source.match(/\buseCanvasInteraction\(/g)).toHaveLength(2)
    expect(source).toMatch(/=>\s*\w+\.spaceDragFramePreview\s*\?\?\s*\w+\.nodeDragFramePreview\b/)
    expect(source).not.toMatch(/\buseCanvasInteraction\(selectNodeDragFramePreview\)/)
    expect(selectorViolations(source, FLOW_HOST)).toEqual([])
  })

  it('every subscriber passes a module-scope selector made only of reads, comparisons and primitives', () => {
    const violations = SUBSCRIBERS.flatMap(file =>
      selectorViolations(readFileSync(file, 'utf8'), file),
    )

    expect(violations).toEqual([])
  })

  describe('the selector check itself', () => {
    const header = "import { useCanvasInteraction } from '../store/canvasStoreContext'\n"

    it.each([
      ['a module-scope field selector', 'const pick = (state) => state.liveNodes\nuse(pick)', 0],
      ['a nested field', 'const pick = (state) => state.a.b\nuse(pick)', 0],
      ['a comparison', 'const pick = (state) => state.a === null\nuse(pick)', 0],
      ['an inline arrow', 'use(state => state.liveNodes)', 1],
      ['an inline function', 'use(function (state) { return state.liveNodes })', 1],
      ['a selector from a call', 'use(makeSelector())', 1],
      ['an object result', 'const pick = (state) => ({ a: state.x })\nuse(pick)', 1],
      ['a block body', 'const pick = (state) => { return state.x }\nuse(pick)', 1],
      ['an array result', 'const pick = (state) => [state.x]\nuse(pick)', 1],
      ['a new instance', 'const pick = (state) => new Set(state.x)\nuse(pick)', 1],
      ['a call in the body', 'const pick = (state) => state.x.filter(Boolean)\nuse(pick)', 1],
      [
        'a selector declared in the component',
        'function C() { const pick = (s) => s.x; use(pick) }',
        1,
      ],
      ['a selector from a parameter', 'function C(pick) { use(pick) }', 1],
      ['a parameter default', 'const pick = (state, none = []) => state.x ?? none\nuse(pick)', 1],
      ['a coalesce with a field', 'const pick = (state) => state.x ?? state.y\nuse(pick)', 0],
      [
        'the two frame previews of the flow host',
        'const pick = (i) => i.spaceDragFramePreview ?? i.nodeDragFramePreview\nuse(pick)',
        0,
      ],
      [
        'a selector shadowed in the component',
        'const pick = (s) => s.x\nfunction C() { const pick = (s) => s.x.slice(); use(pick) }',
        1,
      ],
      ['a tagged template', 'const pick = (state) => tag`x`\nuse(pick)', 1],
      ['a regular expression', 'const pick = (state) => /x/\nuse(pick)', 1],
      ['a let binding', 'let pick = (state) => state.x\nuse(pick)', 1],
      ['a namespace call', 'ctx.useCanvasInteraction(pick)', 1],
    ])('%s: %i (0 = accepted, 1 = violations)', (_name, body, count) => {
      const source = `${header}${body.replace(/\buse\(/g, 'useCanvasInteraction(')}`

      expect(selectorViolations(source).length > 0).toBe(count > 0)
    })

    it('follows an alias of the import', () => {
      const source =
        "import { useCanvasInteraction as useSlice } from '../store/canvasStoreContext'\nuseSlice(state => state.x)"

      expect(selectorViolations(source).length).toBeGreaterThan(0)
    })
  })

  // One hook decides the render priority of every subscriber (arm B of #738). A file that reached
  // the store another way would render its part of a frame in another lane than the nodes.
  it('no file outside the store context reaches the canvas store to subscribe to it', () => {
    const reachers = trackedSourceFiles().filter(file =>
      /\bcreateCanvasStore\b|\bCanvasStoreReadApi\b|^import\s+\{[^}]*\}\s+from\s+'[^']*\/canvasStore'/m.test(
        readFileSync(file, 'utf8'),
      ),
    )

    expect(reachers.sort()).toEqual([`${STORE_DIR}canvasStore.ts`, STORE_CONTEXT].sort())
  })

  // By primitive: `useStore` is `useSyncExternalStore`, sync priority, a frame earlier than arm B
  // renders. It may serve the `ui` and `selection` slices and nothing else, so a generic slice hook
  // added to the context (and used by a third leaf) fails here. The one `subscribe` call is the
  // arm B hook's.
  it('the store context subscribes with useStore only to ui, selection and the session operations, and with subscribe once', () => {
    const source = readFileSync(STORE_CONTEXT, 'utf8')

    expect(source.match(/\buseStore\s*\(/g)).toHaveLength(3)
    expect(source.match(/\buseStore\(api, state => selector\(state\.(\w+)\)\)/g)).toEqual([
      'useStore(api, state => selector(state.ui))',
      'useStore(api, state => selector(state.selection))',
    ])
    // The session's worktree operations are the third, and the only one outside the canvas store.
    expect(source).toContain('useStore(useWorktreeOperationsStore().api, selector)')
    expect(source.match(/\.subscribe\s*\(/g)).toHaveLength(1)
    // The one `useSyncExternalStore` is the document's subscription (S9 of #647).
    expect(source.match(/\buseSyncExternalStore\s*\(/g)).toHaveLength(1)
    expect(source.match(/export function useCanvasInteraction</g)).toHaveLength(1)
  })
})

const INNER = 'src/contexts/workspace/presentation/renderer/components/WorkspaceCanvasInner.tsx'
const DOCUMENT_SUBSCRIBERS = [
  FLOW_HOST,
  CANVAS_EFFECTS,
  COLLAPSE_PROVIDER,
  NAVIGATOR,
  DOCUMENT_NAVIGATION,
  NODE_TYPES,
  TASK_NODE_TYPE,
].map(file => `${CANVAS_DIR}${file}`)

// Decision 2 of S9 (#647): the document reaches the canvas by subscription, and the subscribers are
// leaves: the flow host (the nodes and the Spaces it draws), `CanvasEffects` (the document
// reactions), the collapse provider (the collapse read models) and the minimap dock (its flag),
// and one hook, `useWorkspaceDocumentNavigation`, which the providers call: its two pruning effects
// compare a navigation intent and a directory target with the nodes and the Spaces, and nothing
// renders for a write unless the hook subscribes. The providers render for it and their children
// are Inner's stable elements (`canvasProviders.renderCount.spec.tsx`). Inner and every other hook
// read the document when they run (`useReadCanvasDocument`).
describe('canvas document subscriptions', () => {
  it('names useCanvasDocument only in the store context and the seven subscribers', () => {
    const mentioning = trackedSourceFiles().filter(file => {
      const text = readFileSync(file, 'utf8')
      if (!text.includes('useCanvasDocument')) {
        return false
      }
      let found = false
      walk(parse(text, file), node => {
        if (ts.isIdentifier(node) && node.text === 'useCanvasDocument') {
          found = true
        }
      })
      return found
    })

    // `useCanvasDocumentCommands` is another identifier; the files that name it are not listed.
    expect(mentioning.sort()).toEqual([STORE_CONTEXT, ...DOCUMENT_SUBSCRIBERS].sort())
  })

  it('every subscriber passes a module-scope selector that returns a stored value or a primitive', () => {
    const violations = DOCUMENT_SUBSCRIBERS.flatMap(file =>
      selectorViolations(readFileSync(file, 'utf8'), file, 'useCanvasDocument'),
    )
    const calls = DOCUMENT_SUBSCRIBERS.reduce(
      (count, file) =>
        count + (readFileSync(file, 'utf8').match(/\buseCanvasDocument\(/g) ?? []).length,
      0,
    )

    expect(calls).toBeGreaterThanOrEqual(DOCUMENT_SUBSCRIBERS.length)
    expect(violations).toEqual([])
  })

  it('a selector that builds an object or an array is a violation', () => {
    const header = "import { useCanvasDocument } from '../store/canvasStoreContext'\n"

    expect(
      selectorViolations(
        `${header}const pick = (d) => ({ nodes: d.nodes, spaces: d.spaces })\nuseCanvasDocument(pick)`,
        'source.tsx',
        'useCanvasDocument',
      ).length,
    ).toBeGreaterThan(0)
    expect(
      selectorViolations(
        `${header}const pick = (d) => d.nodes\nuseCanvasDocument(pick)`,
        'source.tsx',
        'useCanvasDocument',
      ),
    ).toEqual([])
  })

  // #810: a window subscribes to the one value it resolves from the Spaces (its mount, its working
  // directory), so a Space write renders the windows whose value it changes and no other. The
  // inputs (the node id, its data, the workspace path) travel as arguments of the one module-scope
  // selector.
  it('the folder, file and task windows each subscribe to the one value they resolve', () => {
    const nodeTypes = readFileSync(`${CANVAS_DIR}${NODE_TYPES}`, 'utf8')
    const task = readFileSync(`${CANVAS_DIR}${TASK_NODE_TYPE}`, 'utf8')

    expect(nodeTypes.match(/\buseCanvasDocument\(/g)).toHaveLength(1)
    expect(nodeTypes).toMatch(/\buseCanvasDocument\(selectFilesystemNodeMountId, id, data\)/)
    expect(task.match(/\buseCanvasDocument\(/g)).toHaveLength(1)
    expect(task).toMatch(/\buseCanvasDocument\(selectTaskWorkingDirectory, id, workspacePath\)/)
    expect(nodeTypes + task).not.toMatch(/\buseReadCanvasDocument\b/)
  })

  describe('the selector check for a parameterised selector', () => {
    const header =
      "import { useCanvasDocument } from '../store/canvasStoreContext'\nimport { resolve } from './resolve'\nfunction local(a, b) { return a }\n"
    const violations = (body: string, hook = 'useCanvasDocument') =>
      selectorViolations(`${header}${body}`, 'source.tsx', hook).length

    it('accepts the call of an import or of a module function with plain inputs', () => {
      expect(
        violations(
          'const pick = (d, id, data) => resolve(id, data, d.spaces)\nuseCanvasDocument(pick, id, data)',
        ),
      ).toBe(0)
      expect(
        violations('const pick = (d, id) => local(d.spaces, id)\nuseCanvasDocument(pick, id)'),
      ).toBe(0)
    })

    it.each([
      [
        'a method call',
        'const pick = (d, id) => d.spaces.find(Boolean)\nuseCanvasDocument(pick, id)',
      ],
      ['an object result', 'const pick = (d, id) => ({ id })\nuseCanvasDocument(pick, id)'],
      [
        'an object argument',
        'const pick = (d, id) => resolve({ id })\nuseCanvasDocument(pick, id)',
      ],
      [
        'an arrow argument',
        'const pick = (d, id) => resolve(() => id)\nuseCanvasDocument(pick, id)',
      ],
      ['an inline selector', 'useCanvasDocument((d, id) => resolve(d.spaces, id), id)'],
      [
        'an input that is built',
        'const pick = (d, id) => resolve(d.spaces, id)\nuseCanvasDocument(pick, { id })',
      ],
      [
        'a call of an unknown name',
        'const pick = (d, id) => unknown(d.spaces, id)\nuseCanvasDocument(pick, id)',
      ],
      [
        'a call in a selector without inputs, whose result is not a primitive by type',
        'const pick = (d) => resolve(d.spaces)\nuseCanvasDocument(pick)',
      ],
    ])('rejects %s', (_name, body) => {
      expect(violations(body)).toBeGreaterThan(0)
    })

    it('does not extend the allowance to another slice', () => {
      expect(
        selectorViolations(
          "import { useCanvasInteraction } from '../store/canvasStoreContext'\nimport { resolve } from './resolve'\nconst pick = (d) => resolve(d.x)\nuseCanvasInteraction(pick)",
          'source.tsx',
          'useCanvasInteraction',
        ).length,
      ).toBeGreaterThan(0)
    })
  })

  // Hooks read what they need when they run: a subscription in a hook or in Inner renders Inner and
  // its 28 hooks for every document write, selection change or canvas resize.
  it("the one exempt hook reads exactly React Flow's two selection flags, and only the selection sync leaf calls it", () => {
    const hookFile = `${HOOKS_DIR}useNodesSelectionActive.ts`
    const source = readFileSync(hookFile, 'utf8')

    expect(source.match(/\buseStore\(/g)).toHaveLength(2)
    expect(source).toContain('useStore(state => state.userSelectionActive)')
    expect(source).toContain('useStore(state => state.nodesSelectionActive)')
    expect(source).not.toMatch(/\buse(CanvasDocument|CanvasSelection|CanvasUi|CanvasInteraction)\(/)

    const name = 'useWorkspaceCanvasNodesSelectionActive'
    const mentioning = trackedSourceFiles().filter(file =>
      new RegExp(`\\b${name}\\b`).test(readFileSync(file, 'utf8')),
    )
    expect(mentioning.sort()).toEqual(
      [hookFile, `${HOOKS_DIR}index.ts`, `${CANVAS_DIR}${SELECTION_SYNC}`].sort(),
    )
    const callers = mentioning.filter(file =>
      new RegExp(`\\b${name}\\(`).test(readFileSync(file, 'utf8')),
    )
    expect(callers.sort()).toEqual([hookFile, `${CANVAS_DIR}${SELECTION_SYNC}`].sort())
  })

  it('no hook under workspaceCanvas/hooks, and not WorkspaceCanvasInner, subscribes to the document, the selection, the ui slice or React Flow', () => {
    const hooks = execFileSync('git', ['ls-files', HOOKS_DIR], { encoding: 'utf8' })
      .split('\n')
      .filter(file => /\.tsx?$/.test(file) && !/\.(spec|test)\./.test(file))
    expect(hooks.length).toBeGreaterThan(80)

    // `useNodesSelectionActive` is the one hook under `hooks/` that subscribes to React Flow's flags.
    // The exemption is narrower than the file: the next row pins its two reads and its one caller,
    // the selection sync leaf.
    // `useWorkspaceDocumentNavigation` may subscribe to the document, and to nothing else: the row
    // after this one pins its two subscriptions and its one caller.
    const offenders = [...hooks, INNER]
      .filter(file => !file.endsWith('hooks/useNodesSelectionActive.ts'))
      .filter(file =>
        (file.endsWith(`/${DOCUMENT_NAVIGATION}`)
          ? /\buseCanvasSelection\(|\buseCanvasUi\(|\buseStore\(/
          : /\buseCanvasDocument\(|\buseCanvasSelection\(|\buseCanvasUi\(|\buseStore\(/
        ).test(readFileSync(file, 'utf8')),
      )

    expect(offenders).toEqual([])
  })

  // The hook subscribes for its pruning effects, and the providers are its one caller: the render
  // it costs is the providers' own, and the contexts keep their identities (see the render-count row).
  it('the document navigation hook subscribes to the nodes and the Spaces only, and only the providers call it', () => {
    const hookFile = `${CANVAS_DIR}${DOCUMENT_NAVIGATION}`
    const source = readFileSync(hookFile, 'utf8')

    expect(source.match(/\buseCanvasDocument\(/g)).toHaveLength(2)
    expect(source).toMatch(/\buseCanvasDocument\(selectNodes\)/)
    expect(source).toMatch(/\buseCanvasDocument\(selectSpaces\)/)

    const callers = trackedSourceFiles().filter(file =>
      /\buseWorkspaceDocumentNavigation\(/.test(readFileSync(file, 'utf8')),
    )
    expect(callers.sort()).toEqual([hookFile, `${CANVAS_DIR}WorkspaceCanvasProviders.tsx`].sort())
  })
})

// What reads React Flow's camera through a selector: the two named selectors, and anything built on
// `transform` in the same file.
const CAMERA_SELECTORS = new Set(['selectViewportZoom', 'selectViewportTransform'])
const CAMERA_HOOKS = new Set(['useViewport', 'useOnViewportChange'])

/**
 * The places `source` subscribes to React Flow's camera: an import or a namespace read of
 * `useViewport` or `useOnViewportChange`, and a `useStore(...)` whose selector reads `transform`
 * (inline, one declared in the file, or one of the named camera selectors). A hook that does either
 * renders `WorkspaceCanvasInner` on every pan and zoom frame (#647 S8).
 */
function cameraSubscriptions(source: string, fileName = 'source.tsx'): string[] {
  const file = parse(source, fileName)
  const where = (node: ts.Node) =>
    `${fileName}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`
  const useStoreNames = new Set<string>()
  const cameraSelectorLocals = new Set<string>()
  const declarations = new Map<string, ts.Node>()
  const found: string[] = []
  walk(file, node => {
    if (ts.isImportSpecifier(node)) {
      const imported = (node.propertyName ?? node.name).text
      if (CAMERA_HOOKS.has(imported)) {
        found.push(`${where(node)}: imports ${imported}`)
      }
      if (CAMERA_SELECTORS.has(imported)) {
        cameraSelectorLocals.add(node.name.text)
      }
      if (imported === 'useStore') {
        useStoreNames.add(node.name.text)
      }
    }
    if (ts.isPropertyAccessExpression(node) && CAMERA_HOOKS.has(node.name.text)) {
      found.push(`${where(node)}: reaches ${node.name.text} through a namespace`)
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      declarations.set(node.name.text, node.initializer)
    }
    if (ts.isFunctionDeclaration(node) && node.name) {
      declarations.set(node.name.text, node)
    }
  })
  const readsTransform = (node: ts.Node): boolean => {
    let reads = false
    walk(node, child => {
      if (
        (ts.isIdentifier(child) &&
          (child.text === 'transform' ||
            CAMERA_SELECTORS.has(child.text) ||
            cameraSelectorLocals.has(child.text))) ||
        (ts.isStringLiteralLike(child) && child.text === 'transform')
      ) {
        reads = true
      }
    })
    return reads
  }
  walk(file, node => {
    if (
      !ts.isCallExpression(node) ||
      !ts.isIdentifier(node.expression) ||
      !useStoreNames.has(node.expression.text)
    ) {
      return
    }
    const selector = node.arguments[0]
    if (!selector) {
      return
    }
    const resolved = ts.isIdentifier(selector)
      ? CAMERA_SELECTORS.has(selector.text) || cameraSelectorLocals.has(selector.text)
        ? selector
        : (declarations.get(selector.text) ?? null)
      : selector
    if (resolved && readsTransform(resolved)) {
      found.push(`${where(node)}: useStore reads the camera`)
    }
  })
  return found
}

// Decision 1 of S8 (#647): React Flow's store is the only live copy of the camera, and a hook that
// WorkspaceCanvasInner calls reads it when it needs it (`getState()`, `getViewport()`), never by
// subscription. A subscription there renders Inner and its whole subtree per frame; the leaves that
// draw the camera (the zoom chip, the edge beacons, the explorer overlay) subscribe themselves.
describe('canvas camera subscriptions', () => {
  // The hooks Inner calls live in `hooks/` and in `collapse/` (`useCanvasCollapse`); `view/` holds
  // the leaves that draw the camera and subscribe to it on purpose.
  it('no hook under workspaceCanvas/hooks or collapse, and not WorkspaceCanvasInner, subscribes to the camera', () => {
    const hooks = execFileSync('git', ['ls-files', HOOKS_DIR, `${CANVAS_DIR}collapse/`], {
      encoding: 'utf8',
    })
      .split('\n')
      .filter(file => /\.tsx?$/.test(file) && !/\.(spec|test)\./.test(file))
    expect(hooks.length).toBeGreaterThan(80)

    const offenders = [...hooks, INNER].flatMap(file => {
      const text = readFileSync(file, 'utf8')
      // A subscription names one of these, so parse only the files that do.
      if (!/useViewport|useOnViewportChange|useStore/.test(text)) {
        return []
      }
      return cameraSubscriptions(text, file)
    })

    expect(offenders).toEqual([])
  })

  describe('the camera check itself', () => {
    const flow = (names: string, body: string) =>
      `import { ${names} } from '@xyflow/react'\n${body}`

    it.each([
      ['an import of useViewport', flow('useViewport', 'const v = useViewport()'), 1],
      [
        'an import of useOnViewportChange',
        flow('useOnViewportChange', 'useOnViewportChange({})'),
        1,
      ],
      [
        'an inline selector of transform',
        flow('useStore', 'useStore(state => state.transform[2])'),
        1,
      ],
      [
        'a selector of transform declared in the file',
        flow('useStore', 'const z = s => s.transform\nuseStore(z)'),
        1,
      ],
      ['the named zoom selector', flow('useStore', 'useStore(selectViewportZoom)'), 1],
      ['the named transform selector', flow('useStore', 'useStore(selectViewportTransform)'), 1],
      ['an inline selector of the width', flow('useStore', 'useStore(state => state.width)'), 0],
      [
        'a selector of another field declared in the file',
        flow('useStore', 'const w = s => s.height\nuseStore(w)'),
        0,
      ],
      [
        'a selector imported under another name',
        flow('useStore', 'useStore(selectDragSurfaceSelectionMode)'),
        0,
      ],
      ['a namespace read', "import * as flow from '@xyflow/react'\nflow.useViewport()", 1],
      [
        'the store api, read at call time',
        flow('useStoreApi', 'useStoreApi().getState().transform'),
        0,
      ],
      ['an import of useReactFlow', flow('useReactFlow', 'useReactFlow().getViewport()'), 0],
    ])(
      '%s (the count is 0 for an accepted source, 1 for a subscription)',
      (_name, source, count) => {
        expect(cameraSubscriptions(source).length > 0).toBe(count > 0)
      },
    )

    it('follows an alias of a named camera selector', () => {
      const aliased = flow(
        'useStore',
        "import { selectViewportZoom as zoomOf } from './x'\nuseStore(zoomOf)",
      )

      expect(cameraSubscriptions(aliased)).toHaveLength(1)
    })

    it('reaches the hooks of collapse/ as well as hooks/', () => {
      const files = execFileSync('git', ['ls-files', HOOKS_DIR, `${CANVAS_DIR}collapse/`], {
        encoding: 'utf8',
      })
      expect(files).toContain('collapse/useCanvasCollapse.ts')
    })

    it('follows an alias of useStore and of the camera hooks', () => {
      const aliasedStore = flow('useStore as useFlow', 'useFlow(s => s.transform)')
      const aliasedHook = flow('useViewport as useCamera', 'useCamera()')

      expect(cameraSubscriptions(aliasedStore)).toHaveLength(1)
      expect(cameraSubscriptions(aliasedHook)).toHaveLength(1)
    })
  })
})

// #821 item 4: the explorer, the worktree operations, the drop warning, collapse undo and the input
// mode live in the `ui` slice, and the leaves that show them subscribe. The same contract as the
// other slices applies: a hook does not subscribe (the first describe), and a leaf passes the one
// module-scope selector of its name that returns a stored value or a primitive. A selector that
// builds an object is never equal to the last one, and under `useStore` it loops.
// Each subscriber and why it is one: a leaf that renders only for what it shows, or a larger
// component that must subscribe because it derives props for children that are not memoized.
const UI_SUBSCRIBER_REASONS: Record<string, string> = {
  [CANVAS_EFFECTS]:
    'renders nothing: it reads the pending focus and the explorer Space for its effects, so a change costs no paint',
  [CANVAS_MENUS]: 'the two menus it shows (context, Space action) open and close in the slice',
  [SPACE_OVERLAY]: 'the Space rename it shows (which Space, the draft) is the slice',
  [COLLAPSE_PROVIDER]:
    'builds the collapse context value, whose canUndoArrange reads the undo history; it re-renders the collapse leaves',
  'view/WorkspaceCanvasWindows.tsx':
    'the dialogs, the drop warning and the worktree windows are what it shows; it re-renders only itself',
  'view/useCanvasMenuDismissals.ts':
    'a leaf hook, called by the menus leaf: it listens only while a menu is open',
  'view/WorkspaceSpaceQuickPreview.tsx':
    'shows the preview and listens for its dismissal; it renders only itself',
  'WorkspaceCanvasView.tsx':
    'derives React Flow props from the explorer Space, the clipboard, the input mode and the capture flag (selectionOnDrag, panOnDrag, data attributes); it re-renders the view and its children that are not memoized, below Inner and the flow host',
  'WorkspaceCanvasProviders.tsx':
    'the document navigation context it provides depends on the explorer Space; it re-renders the providers and the subtree under them whose value changes',
}
const UI_SUBSCRIBERS = Object.keys(UI_SUBSCRIBER_REASONS).map(file => `${CANVAS_DIR}${file}`)

// The worktree operations are written by flows that finish after a workspace switch, so the
// session owns them (the rule of L1 in the fix round of #821) and their hook is its own.
const OPERATIONS_SUBSCRIBER_REASONS: Record<string, string> = {
  'view/WorkspaceCanvasWindows.tsx': 'shows one window per operation, and nothing else',
  'WorkspaceCanvasView.tsx':
    'derives the busy label of each Space from the operations; it re-renders the view, as for the other ui values it subscribes to',
}
const OPERATIONS_SUBSCRIBERS = Object.keys(OPERATIONS_SUBSCRIBER_REASONS).map(
  file => `${CANVAS_DIR}${file}`,
)

describe('canvas ui subscriptions, selectors and callers', () => {
  it('names useCanvasUi only in the store context and the nine leaves', () => {
    const mentioning = trackedSourceFiles().filter(file => {
      const text = readFileSync(file, 'utf8')
      if (!text.includes('useCanvasUi')) {
        return false
      }
      let found = false
      walk(parse(text, file), node => {
        if (ts.isIdentifier(node) && node.text === 'useCanvasUi') {
          found = true
        }
      })
      return found
    })

    expect(mentioning.sort()).toEqual([STORE_CONTEXT, ...UI_SUBSCRIBERS].sort())
  })

  it('gives every subscriber a reason', () => {
    for (const reason of [
      ...Object.values(UI_SUBSCRIBER_REASONS),
      ...Object.values(OPERATIONS_SUBSCRIBER_REASONS),
    ]) {
      expect(reason.length).toBeGreaterThan(20)
    }
  })

  it('names useCanvasWorktreeOperations only in the store context and the two leaves', () => {
    const mentioning = trackedSourceFiles().filter(file => {
      const text = readFileSync(file, 'utf8')
      let found = false
      if (text.includes('useCanvasWorktreeOperations')) {
        walk(parse(text, file), node => {
          if (ts.isIdentifier(node) && node.text === 'useCanvasWorktreeOperations') {
            found = true
          }
        })
      }
      return found
    })

    expect(mentioning.sort()).toEqual([STORE_CONTEXT, ...OPERATIONS_SUBSCRIBERS].sort())
  })

  it('the operation subscribers pass a module-scope selector', () => {
    const violations = OPERATIONS_SUBSCRIBERS.flatMap(file =>
      selectorViolations(readFileSync(file, 'utf8'), file, 'useCanvasWorktreeOperations'),
    )

    expect(violations).toEqual([])
    for (const file of OPERATIONS_SUBSCRIBERS) {
      expect(readFileSync(file, 'utf8')).toMatch(
        /\buseCanvasWorktreeOperations\(selectOperations\)/,
      )
    }
  })

  it('every leaf passes a module-scope selector made only of reads, comparisons and primitives', () => {
    const violations = UI_SUBSCRIBERS.flatMap(file =>
      selectorViolations(readFileSync(file, 'utf8'), file, 'useCanvasUi'),
    )
    const calls = UI_SUBSCRIBERS.reduce(
      (count, file) => count + (readFileSync(file, 'utf8').match(/\buseCanvasUi\(/g) ?? []).length,
      0,
    )

    expect(calls).toBeGreaterThan(UI_SUBSCRIBERS.length)
    expect(violations).toEqual([])
  })

  it('a selector that builds an object or an array is a violation', () => {
    const header = "import { useCanvasUi } from '../store/canvasStoreContext'\n"
    const check = (body: string) =>
      selectorViolations(`${header}${body}`, 'source.tsx', 'useCanvasUi').length

    expect(
      check('const pick = (ui) => ({ id: ui.explorerSpaceId })\nuseCanvasUi(pick)'),
    ).toBeGreaterThan(0)
    expect(check('const pick = (ui) => [ui.explorerSpaceId]\nuseCanvasUi(pick)')).toBeGreaterThan(0)
    expect(check('useCanvasUi(ui => ui.explorerSpaceId)')).toBeGreaterThan(0)
    expect(check('const pick = (ui) => ui.explorerSpaceId\nuseCanvasUi(pick)')).toBe(0)
  })

  it('the leaves of the explorer, the warning and the undo history read them by selector', () => {
    const read = (file: string) => readFileSync(`${CANVAS_DIR}${file}`, 'utf8')

    expect(read('view/WorkspaceSpaceQuickPreview.tsx')).toMatch(
      /\buseCanvasUi\(selectQuickPreview\)/,
    )
    expect(read(COLLAPSE_PROVIDER)).toMatch(/\buseCanvasUi\(selectCollapseUndo\)/)
    expect(read('view/WorkspaceCanvasWindows.tsx')).toMatch(
      /\buseCanvasUi\(selectWorktreeMismatchDrop\)/,
    )
  })
})
