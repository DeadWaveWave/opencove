// The rule `mock-target` of `scripts/check-test-gates.mjs`: a module mock must name a file that
// exists. Vitest accepts a mock of any path and says nothing, so a mock that was not moved with its
// file replaces nothing, and the test runs the real module while it reads as if it did not. A path
// that is computed cannot be checked, so it is refused too.
//
// What it cannot see: a package name, and a mock of a file that exists but that the code under test
// does not import.
import { posix } from 'node:path'
import ts from 'typescript6'

/** The aliases of `vitest.config.ts` that point into the sources. */
export const SOURCE_ALIASES = {
  '@': 'src',
  '@app': 'src/app',
  '@contexts': 'src/contexts',
  '@platform': 'src/platform',
  '@shared': 'src/shared',
}

const MOCK_CALLS = new Set(['mock', 'doMock', 'unmock', 'doUnmock'])
const MOCK_OWNERS = new Set(['vi', 'vitest', 'jest'])
// Finds the calls without parsing. A file is parsed only when one of them breaks the rule, or is
// written in a way that this expression does not read.
const CANDIDATE =
  /\b(?:vi|vitest|jest)\s*\.\s*(?:mock|doMock|unmock|doUnmock)\b(?:\s*\(\s*(?:import\(\s*)?(['"`])([^'"`$\n]+)\1)?/g
const EXTENSIONS = ['', '.ts', '.tsx', '.mts', '.mjs', '.js', '.jsx', '.json', '.d.ts']

/** The path of a mocked module without its extension, from the repository root; `null` for a package. */
export function mockTargetPath(filePath, specifier) {
  const bare = specifier.replace(/[?#].*$/, '')
  if (/^\.{1,2}(?:\/|$)/.test(bare)) {
    return posix.join(posix.dirname(filePath), bare)
  }
  if (bare.startsWith('/src/')) {
    return bare.slice(1)
  }
  const slash = bare.indexOf('/')
  const root = slash > 0 ? SOURCE_ALIASES[bare.slice(0, slash)] : undefined
  return root === undefined ? null : posix.join(root, bare.slice(slash + 1))
}

function targetExists(target, fileExists) {
  // `./x.js` may name `x.ts`, as TypeScript and Vite read it.
  const stems = [target, target.replace(/\.([cm]?)jsx?$/, '')]
  return stems.some(stem =>
    [stem, `${stem}/index`].some(path => EXTENSIONS.some(ending => fileExists(path + ending))),
  )
}

function specifierOf(argument) {
  if (argument && ts.isCallExpression(argument)) {
    return argument.expression.kind === ts.SyntaxKind.ImportKeyword
      ? specifierOf(argument.arguments[0])
      : null
  }
  return argument && ts.isStringLiteralLike(argument) ? argument.text : null
}

/**
 * The mocks of `source` that break the rule, as `{ line, call, specifier, target }`: `target` is the
 * file that is missing, and `null` where the path is computed. `fileExists` answers for a path from
 * the repository root.
 */
export function brokenMockTargets(filePath, source, fileExists) {
  const isBroken = specifier => {
    const target = specifier ? mockTargetPath(filePath, specifier) : ''
    return target === '' || (target !== null && !targetExists(target, fileExists))
  }
  if (![...source.matchAll(CANDIDATE)].some(([, , specifier]) => isBroken(specifier))) {
    return []
  }
  const kind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sourceFile = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, kind)
  const broken = []
  const visit = node => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      MOCK_CALLS.has(node.expression.name.text) &&
      MOCK_OWNERS.has(node.expression.expression.getText(sourceFile))
    ) {
      const specifier = specifierOf(node.arguments[0])
      if (isBroken(specifier)) {
        broken.push({
          line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
          call: node.expression.getText(sourceFile),
          specifier: specifier ?? node.arguments[0]?.getText(sourceFile) ?? '',
          target: specifier === null ? null : mockTargetPath(filePath, specifier),
        })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return broken
}
