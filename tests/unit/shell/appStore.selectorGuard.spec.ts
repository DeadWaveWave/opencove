import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const RENDERER_DIR = 'src/app/renderer/'

// A component that calls `useAppStore()` with no selector subscribes to the whole store, and the
// store holds every workspace's document: it renders for every canvas write (#821 item 3). Each
// subscription names what it shows. A call that selects the whole state (`state => state`) is the
// same subscription and is refused as well.
//
// Shrink-only: an entry is a file that cannot select yet, with the reason. The list ends empty.
const WHOLE_STORE_SUBSCRIPTIONS: Record<string, string> = {}

function rendererFiles(): string[] {
  const files = execFileSync('git', ['ls-files', RENDERER_DIR], { encoding: 'utf8' })
    .split('\n')
    .filter(file => /\.tsx?$/.test(file))
  expect(files.length).toBeGreaterThan(300)
  return files
}

function isWholeStoreSelector(argument: ts.Expression): boolean {
  if (!ts.isArrowFunction(argument)) {
    return false
  }
  const [parameter] = argument.parameters
  if (!parameter || !ts.isIdentifier(parameter.name)) {
    return false
  }
  return ts.isIdentifier(argument.body) && argument.body.text === parameter.name.text
}

/** The `line` of each `useAppStore()` or `useAppStore(state => state)` call in the source. */
function findWholeStoreSubscriptions(source: string, fileName = 'file.tsx'): number[] {
  const file = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  )
  const lines: number[] = []
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'useAppStore' &&
      (node.arguments.length === 0 || isWholeStoreSelector(node.arguments[0]))
    ) {
      lines.push(file.getLineAndCharacterOfPosition(node.getStart()).line + 1)
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return lines
}

describe('app store subscriptions', () => {
  it('no file under src/app/renderer subscribes to the whole app store, but the listed exceptions', () => {
    const offenders = rendererFiles().filter(
      file => findWholeStoreSubscriptions(readFileSync(file, 'utf8'), file).length > 0,
    )

    expect(offenders.sort()).toEqual(Object.keys(WHOLE_STORE_SUBSCRIPTIONS).sort())
  })

  it('every exception still subscribes to the whole store and says why', () => {
    for (const [file, reason] of Object.entries(WHOLE_STORE_SUBSCRIPTIONS)) {
      expect(reason.trim().length).toBeGreaterThan(0)
      expect(findWholeStoreSubscriptions(readFileSync(file, 'utf8'), file)).not.toEqual([])
    }
  })

  it('refuses the calls it exists for and accepts a selector', () => {
    expect(findWholeStoreSubscriptions('const { workspaces } = useAppStore()')).toEqual([1])
    expect(findWholeStoreSubscriptions('const s = useAppStore(state => state)')).toEqual([1])
    expect(findWholeStoreSubscriptions('const w = useAppStore(state => state.workspaces)')).toEqual(
      [],
    )
    expect(findWholeStoreSubscriptions('const s = useAppStore.getState()')).toEqual([])
  })
})
