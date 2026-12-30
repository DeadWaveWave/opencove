import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import ts from 'typescript6'
import { describe, expect, it } from 'vitest'

const RENDERER_DIR = 'src/app/renderer/'

// A component that calls `useAppStore()` with no selector subscribes to the whole store, and the
// store holds every workspace's document: it renders for every canvas write (#821 item 3). Each
// subscription names what it shows. These shapes are the same subscription and are refused too:
// `useAppStore(undefined)`, an identity selector (`s => s`, `s => { return s }`, `function (s) {
// return s }`). Under `src/app/renderer/shell/` a selector that hands back `state.workspaces`
// itself (or an object or array holding it) renders for every canvas write as well; it is refused
// unless it is `useAppStoreWhileActive` (subscribed while a surface is open) or compares its
// selection with an equality function.
//
// Shrink-only: an entry is a file that cannot select yet, with the reason. The lists end empty.
const WHOLE_STORE_SUBSCRIPTIONS: Record<string, string> = {}
const RAW_WORKSPACES_SUBSCRIPTIONS: Record<string, string> = {}

const SHELL_DIR = 'src/app/renderer/shell/'
const SELECTION_HOOKS: Record<string, { selectorIndex: number; equalityIndex: number | null }> = {
  useAppStore: { selectorIndex: 0, equalityIndex: null },
  useAppStoreSelection: { selectorIndex: 0, equalityIndex: 1 },
  useAppStoreWhileActive: { selectorIndex: 1, equalityIndex: null },
}

function rendererFiles(): string[] {
  const files = execFileSync('git', ['ls-files', RENDERER_DIR], { encoding: 'utf8' })
    .split('\n')
    .filter(file => /\.tsx?$/.test(file))
  expect(files.length).toBeGreaterThan(300)
  return files
}

type SelectorFunction = ts.ArrowFunction | ts.FunctionExpression

function isSelectorFunction(node: ts.Node | undefined): node is SelectorFunction {
  return node !== undefined && (ts.isArrowFunction(node) || ts.isFunctionExpression(node))
}

function unwrap(expression: ts.Expression): ts.Expression {
  return ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression)
    ? unwrap(expression.expression)
    : expression
}

/** The expressions a selector hands back: its expression body, or its `return` statements. */
function returnedExpressions(selector: SelectorFunction): ts.Expression[] {
  if (!ts.isBlock(selector.body)) {
    return [unwrap(selector.body)]
  }
  const returned: ts.Expression[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isReturnStatement(node) && node.expression) {
      returned.push(unwrap(node.expression))
    }
    if (!ts.isFunctionLike(node) || node === selector) {
      ts.forEachChild(node, visit)
    }
  }
  visit(selector.body)
  return returned
}

function isWholeStoreSelector(argument: ts.Expression | undefined): boolean {
  if (argument === undefined) {
    return true
  }
  if (ts.isIdentifier(argument) && argument.text === 'undefined') {
    return true
  }
  if (!isSelectorFunction(argument)) {
    return false
  }
  const [parameter] = argument.parameters
  if (!parameter || !ts.isIdentifier(parameter.name)) {
    return false
  }
  const name = parameter.name.text
  return returnedExpressions(argument).some(
    expression => ts.isIdentifier(expression) && expression.text === name,
  )
}

/** Whether the selector hands back `state.workspaces` itself, alone or inside an object or array. */
function returnsWorkspacesItself(selector: SelectorFunction): boolean {
  const [parameter] = selector.parameters
  if (!parameter || !ts.isIdentifier(parameter.name)) {
    return false
  }
  const name = parameter.name.text
  const holds = (expression: ts.Expression): boolean => {
    const value = unwrap(expression)
    if (ts.isPropertyAccessExpression(value)) {
      return (
        value.name.text === 'workspaces' &&
        ts.isIdentifier(value.expression) &&
        value.expression.text === name
      )
    }
    if (ts.isObjectLiteralExpression(value)) {
      return value.properties.some(
        property => ts.isPropertyAssignment(property) && holds(property.initializer),
      )
    }
    if (ts.isArrayLiteralExpression(value)) {
      return value.elements.some(element => holds(element))
    }
    if (ts.isConditionalExpression(value)) {
      return holds(value.whenTrue) || holds(value.whenFalse)
    }
    return false
  }
  return returnedExpressions(selector).some(holds)
}

type Finding = { line: number; kind: 'whole-store' | 'raw-workspaces' }

/** The `useAppStore` family calls in the source that subscribe too widely. */
function findWideSubscriptions(source: string, fileName = 'file.tsx'): Finding[] {
  const file = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  )
  const inShell = fileName.startsWith(SHELL_DIR) && !/\.(spec|test)\./.test(fileName)
  const findings: Finding[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const hook = SELECTION_HOOKS[node.expression.text]
      const line = file.getLineAndCharacterOfPosition(node.getStart()).line + 1
      if (hook) {
        const selector = node.arguments[hook.selectorIndex] as ts.Expression | undefined
        if (hook.selectorIndex === 0 && isWholeStoreSelector(selector)) {
          findings.push({ line, kind: 'whole-store' })
        } else if (
          inShell &&
          node.expression.text !== 'useAppStoreWhileActive' &&
          isSelectorFunction(selector) &&
          (hook.equalityIndex === null || node.arguments[hook.equalityIndex] === undefined) &&
          returnsWorkspacesItself(selector)
        ) {
          findings.push({ line, kind: 'raw-workspaces' })
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return findings
}

function offendersOf(kind: Finding['kind']): string[] {
  return rendererFiles()
    .filter(file =>
      findWideSubscriptions(readFileSync(file, 'utf8'), file).some(
        finding => finding.kind === kind,
      ),
    )
    .sort()
}

describe('app store subscriptions', () => {
  // The first two parse every renderer file: 1.9 s in a full local run, 3.4 s measured while seven
  // agents shared the four cores.
  it('no file under src/app/renderer subscribes to the whole app store, but the listed exceptions', () => {
    expect(offendersOf('whole-store')).toEqual(Object.keys(WHOLE_STORE_SUBSCRIPTIONS).sort())
  }, 30_000)

  it('no shell file selects the workspaces themselves, but the listed exceptions', () => {
    expect(offendersOf('raw-workspaces')).toEqual(Object.keys(RAW_WORKSPACES_SUBSCRIPTIONS).sort())
  }, 30_000)

  it('every exception still subscribes too widely and says why', () => {
    const lists = [
      [WHOLE_STORE_SUBSCRIPTIONS, 'whole-store'],
      [RAW_WORKSPACES_SUBSCRIPTIONS, 'raw-workspaces'],
    ] as const
    for (const [list, kind] of lists) {
      for (const [file, reason] of Object.entries(list)) {
        expect(reason.trim().length).toBeGreaterThan(0)
        const findings = findWideSubscriptions(readFileSync(file, 'utf8'), file)
        expect(findings.some(finding => finding.kind === kind)).toBe(true)
      }
    }
  })

  const shellFile = `${SHELL_DIR}X.tsx`
  const kinds = (source: string, file = shellFile): string[] =>
    findWideSubscriptions(source, file).map(finding => finding.kind)

  it.each([
    'const { workspaces } = useAppStore()',
    'const s = useAppStore(undefined)',
    'const s = useAppStore(state => state)',
    'const s = useAppStore(state => { return state })',
    'const s = useAppStore(function (state) { return state })',
    'const s = useAppStore((state) => (state))',
    'const s = useAppStore<Store>()',
  ])('refuses the whole store: %s', source => {
    expect(kinds(source)).toEqual(['whole-store'])
  })

  it.each([
    'const w = useAppStore(state => state.workspaces)',
    'const w = useAppStore(s => ({ workspaces: s.workspaces }))',
    'const w = useAppStore(s => { return [s.workspaces] })',
    'const w = useAppStoreSelection(s => s.workspaces)',
    'const w = useAppStore(function (s) { return s.workspaces })',
    'const w = useAppStore(s => (s.activeWorkspaceId ? s.workspaces : []))',
  ])('refuses the workspaces themselves in the shell: %s', source => {
    expect(kinds(source)).toEqual(['raw-workspaces'])
    expect(kinds(source, 'src/app/renderer/other/X.tsx')).toEqual([])
  })

  it.each([
    'const a = useAppStore(state => state.agentSettings)',
    'const a = useAppStore(state => state.workspaces.length)',
    'const a = useAppStore(state => state.workspaces.find(w => w.id === id))',
    'const a = useAppStore(state => state.workspaces.map(w => w.id).join())',
    'const a = useAppStore.getState().workspaces',
    'const a = useAppStoreWhileActive(open, state => state.workspaces, [])',
    'const a = useAppStoreSelection(s => ({ w: s.workspaces, k: 1 }), (l, r) => l.k === r.k)',
    'const a = useAppStoreSelection(selectWorkspaceIds, shallow)',
  ])('accepts a narrower selector: %s', source => {
    expect(kinds(source)).toEqual([])
  })
})
