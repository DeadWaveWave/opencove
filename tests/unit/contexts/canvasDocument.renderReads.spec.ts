import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const RENDERER_DIR = 'src/contexts/workspace/presentation/renderer/'
const READER_HOOK = 'useReadCanvasDocument'

function parse(source: string, fileName: string): ts.SourceFile {
  return ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
}

function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node)
  ts.forEachChild(node, child => walk(child, visit))
}

function isFunctionLike(node: ts.Node): node is ts.FunctionLikeDeclaration {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isGetAccessor(node) ||
    ts.isSetAccessor(node) ||
    ts.isConstructorDeclaration(node)
  )
}

function enclosingFunction(node: ts.Node): ts.Node | null {
  for (let current = node.parent; current; current = current.parent) {
    if (isFunctionLike(current)) {
      return current
    }
  }
  return null
}

function calleeName(call: ts.CallExpression): string | null {
  const callee = call.expression
  if (ts.isIdentifier(callee)) {
    return callee.text
  }
  return ts.isPropertyAccessExpression(callee) ? callee.name.text : null
}

/**
 * The render-time reads of the document in `source`: a call of the function that
 * `useReadCanvasDocument()` returned (under any local name of the hook), made where the nearest
 * enclosing function is the component or hook that declared the reader, or made by a `useMemo`
 * factory, which runs at render. A call in a callback, an effect body or a `useState` initializer
 * is a call at run time and is allowed. `WorkspaceCanvasInner` renders for configuration only, so
 * a value read at render is stale until the next configuration change: subscribe with
 * `useCanvasDocument` instead.
 */
export function renderDocumentReads(source: string, fileName = 'source.tsx'): string[] {
  const file = parse(source, fileName)
  const hookNames = new Set<string>()
  const where = (node: ts.Node) =>
    `${fileName}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`
  walk(file, node => {
    if (ts.isImportSpecifier(node) && (node.propertyName ?? node.name).text === READER_HOOK) {
      hookNames.add(node.name.text)
    }
  })
  if (hookNames.size === 0) {
    return []
  }
  const isHookCall = (node: ts.Node): node is ts.CallExpression =>
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    hookNames.has(node.expression.text)

  // reader name -> the function that declared it (null: module scope)
  const readers: Array<{ name: string; owner: ts.Node | null }> = []
  const found: string[] = []
  walk(file, node => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      isHookCall(node.initializer)
    ) {
      readers.push({ name: node.name.text, owner: enclosingFunction(node) })
    }
    // `useReadCanvasDocument()()` is a read made on the spot.
    if (ts.isCallExpression(node) && isHookCall(node.expression)) {
      if (enclosingFunction(node) !== null) {
        found.push(`${where(node)}: reads the document at render`)
      }
    }
  })
  // An alias of a reader is a reader: `const read = readDocument`, and a destructuring of an object
  // or array literal that holds one (`const { read } = { read: readDocument }`). Followed until
  // nothing new is found, so an alias of an alias counts.
  const unwrap = (expression: ts.Expression): ts.Expression => {
    let current = expression
    while (
      ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isNonNullExpression(current) ||
      ts.isSatisfiesExpression(current)
    ) {
      current = current.expression
    }
    return current
  }
  const readerNamed = (expression: ts.Expression, from: ts.Node): boolean => {
    const target = unwrap(expression)
    return (
      ts.isIdentifier(target) &&
      readers.some(
        reader => reader.name === target.text && reader.owner === enclosingFunction(from),
      )
    )
  }
  const addAlias = (name: ts.Identifier, node: ts.Node): boolean => {
    const owner = enclosingFunction(node)
    if (readers.some(reader => reader.name === name.text && reader.owner === owner)) {
      return false
    }
    readers.push({ name: name.text, owner })
    return true
  }
  for (let changed = true; changed; ) {
    changed = false
    walk(file, node => {
      if (!ts.isVariableDeclaration(node) || !node.initializer) {
        return
      }
      if (ts.isIdentifier(node.name) && readerNamed(node.initializer, node)) {
        changed = addAlias(node.name, node) || changed
        return
      }
      const initializer = unwrap(node.initializer)
      if (ts.isObjectBindingPattern(node.name) && ts.isObjectLiteralExpression(initializer)) {
        for (const element of node.name.elements) {
          const key = (element.propertyName ?? element.name).getText(file)
          const property = initializer.properties.find(
            candidate => candidate.name !== undefined && candidate.name.getText(file) === key,
          )
          const value = property
            ? ts.isShorthandPropertyAssignment(property)
              ? property.name
              : ts.isPropertyAssignment(property)
                ? property.initializer
                : null
            : null
          if (ts.isIdentifier(element.name) && value && readerNamed(value, node)) {
            changed = addAlias(element.name, node) || changed
          }
        }
      }
      if (ts.isArrayBindingPattern(node.name) && ts.isArrayLiteralExpression(initializer)) {
        node.name.elements.forEach((element, index) => {
          const value = initializer.elements[index]
          if (
            ts.isBindingElement(element) &&
            ts.isIdentifier(element.name) &&
            value &&
            readerNamed(value, node)
          ) {
            changed = addAlias(element.name, node) || changed
          }
        })
      }
    })
  }
  const flag = (call: ts.CallExpression, name: string, why: string) =>
    found.push(`${where(call)}: ${name}() ${why}`)

  walk(file, node => {
    if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) {
      return
    }
    const name = node.expression.text
    const matching = readers.filter(reader => reader.name === name)
    if (matching.length === 0) {
      return
    }
    const nearest = enclosingFunction(node)
    if (matching.some(reader => reader.owner === nearest)) {
      flag(node, name, 'reads the document at render')
      return
    }
    // The factory of `useMemo` runs at render, in the function that declared the reader.
    if (
      nearest &&
      nearest.parent &&
      ts.isCallExpression(nearest.parent) &&
      calleeName(nearest.parent) === 'useMemo' &&
      nearest.parent.arguments[0] === nearest &&
      matching.some(reader => reader.owner === enclosingFunction(nearest))
    ) {
      flag(node, name, 'reads the document in a useMemo factory, which runs at render')
    }
  })
  return found
}

function rendererSourceFiles(): string[] {
  const files = execFileSync('git', ['ls-files', RENDERER_DIR], { encoding: 'utf8' })
    .split('\n')
    .filter(file => /\.tsx?$/.test(file) && !/\.(spec|test)\./.test(file))
  expect(files.length).toBeGreaterThan(300)
  return files
}

function findings(): string[] {
  return rendererSourceFiles().flatMap(file => {
    const text = readFileSync(file, 'utf8')
    return text.includes(READER_HOOK) ? renderDocumentReads(text, file) : []
  })
}

const NODE_TYPES = `${RENDERER_DIR}components/workspaceCanvas/nodeTypes`

// Render-time reads that stay, one entry per file, with the reason. The list may only shrink: the
// row after the scan fails for an entry that no longer matches a finding.
const ALLOWED_RENDER_READS: ReadonlyArray<{ file: string; reason: string }> = [
  {
    file: `${NODE_TYPES}.tsx`,
    reason:
      'a document or folder window reads the Spaces to resolve its mount. It is memoised on its React Flow props, and neither Inner nor a document write rendered it before S9 PR 4 either: a Space write that leaves the node data alone never reached it. A per-window subscription to the Spaces would render every such window for each Space write.',
  },
  {
    file: `${NODE_TYPES}.task.tsx`,
    reason:
      'a task window reads the Spaces to resolve its working directory, under the same rule as nodeTypes.tsx.',
  },
]

describe('render-time reads of the canvas document', () => {
  // `WorkspaceCanvasInner` renders for configuration only (S9 PR 4): what a component or hook reads
  // from the document at render is stale after the next write. Render-time values come from
  // `useCanvasDocument(selector)`, and a function that runs later calls the reader.
  it('no component or hook calls the reader of useReadCanvasDocument while it renders', () => {
    const allowed = ALLOWED_RENDER_READS.map(entry => entry.file)
    const offenders = findings().filter(finding => !allowed.some(file => finding.startsWith(file)))

    expect(
      offenders.map(
        offender =>
          `${offender}; a value read at render goes stale because the canvas no longer renders on document writes, use useCanvasDocument(selector) or read inside a callback or effect`,
      ),
    ).toEqual([])
  })

  it('every allowed render read is still a finding', () => {
    const all = findings()

    expect(
      ALLOWED_RENDER_READS.filter(entry => !all.some(finding => finding.startsWith(entry.file))),
    ).toEqual([])
  })

  describe('the check itself', () => {
    const header = `import { useReadCanvasDocument } from '../store/canvasStoreContext'\n`

    it.each([
      [
        'a read in the hook body',
        'function useX() { const read = useReadCanvasDocument(); const d = read(); return d }',
        1,
      ],
      [
        'a read in an arrow component body',
        'const C = () => { const read = useReadCanvasDocument(); const { nodes } = read(); return nodes }',
        1,
      ],
      [
        'a read in a callback',
        'function useX() { const read = useReadCanvasDocument(); return useCallback(() => read().nodes, [read]) }',
        0,
      ],
      [
        'a read in an effect body',
        'function useX() { const read = useReadCanvasDocument(); useEffect(() => { read() }, [read]) }',
        0,
      ],
      [
        'a read in a useState initializer',
        'function useX() { const read = useReadCanvasDocument(); const [v] = useState(() => read().viewport); return v }',
        0,
      ],
      [
        'a read in a useMemo factory',
        'function useX() { const read = useReadCanvasDocument(); return useMemo(() => read().nodes, [read]) }',
        1,
      ],
      [
        'a read in a callback inside a useMemo factory',
        'function useX() { const read = useReadCanvasDocument(); return useMemo(() => () => read().nodes, [read]) }',
        0,
      ],
      [
        'a read in React.useMemo',
        'function useX() { const read = useReadCanvasDocument(); return React.useMemo(() => read().nodes, [read]) }',
        1,
      ],
      [
        'a read as a useRef argument',
        'function useX() { const read = useReadCanvasDocument(); return useRef(read().nodes) }',
        1,
      ],
      [
        'the reader passed on without a call',
        'function useX() { const read = useReadCanvasDocument(); return useOther(read) }',
        0,
      ],
      [
        'a call on the hook result at render',
        'function useX() { return useReadCanvasDocument()().nodes }',
        1,
      ],
      [
        'a read through an alias of the reader',
        'function useX() { const read = useReadCanvasDocument(); const again = read; return again().nodes }',
        1,
      ],
      [
        'a read through an alias of an alias, as a cast',
        'function useX() { const read = useReadCanvasDocument(); const a = read; const b = (a as () => unknown); return b() }',
        1,
      ],
      [
        'a read through a destructured object that holds the reader',
        'function useX() { const read = useReadCanvasDocument(); const { reader } = { reader: read }; return reader().nodes }',
        1,
      ],
      [
        'a read through a destructured shorthand and an array',
        'function useX() { const read = useReadCanvasDocument(); const { read: r } = { read }; const [q] = [r]; return q() }',
        1,
      ],
      [
        'an alias that is only called in a callback',
        'function useX() { const read = useReadCanvasDocument(); const again = read; return useCallback(() => again().nodes, [again]) }',
        0,
      ],
      [
        'a nested function that declares its own reader',
        'function useX() { const read = useReadCanvasDocument(); const inner = () => { const read = useReadCanvasDocument(); return read() }; return inner }',
        1,
      ],
    ])('%s: %i finding(s)', (_name, body, count) => {
      expect(renderDocumentReads(`${header}${body}`)).toHaveLength(count)
    })

    it('follows an alias of the import and names the file and line', () => {
      const source =
        "import { useReadCanvasDocument as useReader } from '../store/canvasStoreContext'\nfunction useX() {\n  const read = useReader()\n  return read()\n}"

      expect(renderDocumentReads(source, 'hooks/useX.ts')).toEqual([
        'hooks/useX.ts:4: read() reads the document at render',
      ])
    })
  })
})
