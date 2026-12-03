import ts from 'typescript6'

/**
 * Finds the calls that write text into a terminal (or into the stream a terminal replays), says
 * whether their argument spells a bare line feed, and finds the files that hold an xterm at all.
 * Built on the TypeScript AST, so it reads the cooked text of string literals: an escaped
 * backslash is not a line feed, a raw line break in a template is.
 *
 * A sink is a call of
 *  - `<receiver>.write(...)` or `.writeln(...)` (optional chain or not) whose receiver ends in a
 *    name `terminal`, `term` or `xterm` (any case; `terminalRef.current` counts as `terminal`), or
 *  - one of the named sinks, bare or as a member.
 * Limits, by design: text from a function's return value or from a `let` is not followed, and an
 * identifier is resolved one level to a same-file `const`. `auditTerminalFiles` backs this up: every
 * file that imports an xterm module must be listed by a person who audited it.
 */

const NAMED_SINKS = new Set([
  'handleChunk',
  'writeChunk',
  'writeTerminalReplayAsync',
  'writeTerminalChunkAndCapture',
  'appendInactiveTerminalChunk',
])
const WRITE_METHODS = new Set(['write', 'writeln'])
const TERMINAL_RECEIVER_NAMES = new Set(['terminal', 'term', 'xterm'])
/** Builders whose result is safe by construction: they emit CR+LF only. */
const LOCAL_TEXT_BUILDERS = new Set(['localTerminalText', 'formatProcessExitNotice'])

export type TerminalWriteSite = { line: number; sink: string; bareLineFeed: boolean }

function parse(source: string, fileName: string): ts.SourceFile {
  return ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
}

function walk(node: ts.Node, visit: (node: ts.Node) => boolean | void): void {
  if (visit(node) === false) {
    return
  }
  ts.forEachChild(node, child => walk(child, visit))
}

function unwrap(expression: ts.Expression): ts.Expression {
  let current = expression
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isTypeAssertionExpression(current)
  ) {
    current = current.expression
  }
  return current
}

function lastNames(expression: ts.Expression): string[] {
  const names: string[] = []
  let current = unwrap(expression)
  while (ts.isPropertyAccessExpression(current)) {
    names.push(current.name.text)
    current = unwrap(current.expression)
  }
  if (ts.isIdentifier(current)) {
    names.push(current.text)
  }
  return names
}

function isTerminalReceiver(receiver: ts.Expression): boolean {
  const names = lastNames(receiver)
  const last = names[0] === 'current' ? names[1] : names[0]
  return last !== undefined && TERMINAL_RECEIVER_NAMES.has(last.replace(/Ref$/, '').toLowerCase())
}

function sinkName(call: ts.CallExpression): string | null {
  const callee = unwrap(call.expression)
  if (ts.isIdentifier(callee)) {
    return NAMED_SINKS.has(callee.text) ? callee.text : null
  }
  if (!ts.isPropertyAccessExpression(callee)) {
    return null
  }
  const name = callee.name.text
  if (NAMED_SINKS.has(name) || (WRITE_METHODS.has(name) && isTerminalReceiver(callee.expression))) {
    return callee.getText()
  }
  return null
}

function isLocalTextBuilderCall(node: ts.Node): boolean {
  if (!ts.isCallExpression(node)) {
    return false
  }
  const callee = unwrap(node.expression)
  const name = ts.isIdentifier(callee)
    ? callee.text
    : ts.isPropertyAccessExpression(callee)
      ? callee.name.text
      : null
  return name !== null && LOCAL_TEXT_BUILDERS.has(name)
}

function isTextPiece(
  node: ts.Node,
): node is
  | ts.StringLiteral
  | ts.NoSubstitutionTemplateLiteral
  | ts.TemplateHead
  | ts.TemplateMiddle
  | ts.TemplateTail {
  return (
    ts.isStringLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    ts.isTemplateHead(node) ||
    ts.isTemplateMiddle(node) ||
    ts.isTemplateTail(node)
  )
}

/** Same-file `const` initialisers by name, for the one level of indirection the scan follows. */
function collectConstInitializers(file: ts.SourceFile): Map<string, ts.Expression[]> {
  const initializers = new Map<string, ts.Expression[]>()
  walk(file, node => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      ts.isVariableDeclarationList(node.parent) &&
      (node.parent.flags & ts.NodeFlags.Const) !== 0
    ) {
      initializers.set(node.name.text, [
        ...(initializers.get(node.name.text) ?? []),
        node.initializer,
      ])
    }
  })
  return initializers
}

/** True when a piece of cooked text in `root` holds a LF that no CR precedes. */
function holdsBareLineFeed(root: ts.Node): boolean {
  let found = false
  walk(root, node => {
    if (found || isLocalTextBuilderCall(node)) {
      return false
    }
    if (isTextPiece(node) && /(?<!\r)\n/.test(node.text)) {
      found = true
    }
    return undefined
  })
  return found
}

function argumentHoldsBareLineFeed(
  call: ts.CallExpression,
  constants: Map<string, ts.Expression[]>,
): boolean {
  return call.arguments.some(argument => {
    if (holdsBareLineFeed(argument)) {
      return true
    }
    let viaConstant = false
    walk(argument, node => {
      if (isLocalTextBuilderCall(node)) {
        return false
      }
      if (
        ts.isIdentifier(node) &&
        !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)
      ) {
        viaConstant ||= (constants.get(node.text) ?? []).some(holdsBareLineFeed)
      }
      return undefined
    })
    return viaConstant
  })
}

export function findTerminalWriteSites(
  source: string,
  fileName = 'source.tsx',
): TerminalWriteSite[] {
  const file = parse(source, fileName)
  const constants = collectConstInitializers(file)
  const sites: TerminalWriteSite[] = []
  walk(file, node => {
    if (ts.isCallExpression(node)) {
      const sink = sinkName(node)
      if (sink !== null) {
        sites.push({
          line: file.getLineAndCharacterOfPosition(node.getStart()).line + 1,
          sink,
          bareLineFeed: argumentHoldsBareLineFeed(node, constants),
        })
      }
    }
  })
  return sites
}

function isXtermModule(specifier: string): boolean {
  return (
    /^@xterm\/(xterm|headless)(\/|$)/.test(specifier) ||
    /(^|\/)xtermParser(\.[cm]?[jt]sx?)?$/.test(specifier)
  )
}

/** Whether the file imports (or requires) `@xterm/xterm`, `@xterm/headless` or the shared parser module. */
export function importsXterm(source: string, fileName = 'source.tsx'): boolean {
  const file = parse(source, fileName)
  let imports = false
  walk(file, node => {
    const specifier =
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
        ? node.moduleSpecifier.text
        : ts.isExternalModuleReference(node) && ts.isStringLiteral(node.expression)
          ? node.expression.text
          : ts.isCallExpression(node) &&
              (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
                (ts.isIdentifier(node.expression) && node.expression.text === 'require')) &&
              node.arguments[0] &&
              ts.isStringLiteral(node.arguments[0])
            ? node.arguments[0].text
            : null
    imports ||= specifier !== null && isXtermModule(specifier)
  })
  return imports
}

/** A cheap pre-filter, so only files that can matter are parsed. It never excludes a real match. */
const MAY_HOLD_TERMINAL = new RegExp(`@xterm/|xtermParser|write|${[...NAMED_SINKS].join('|')}`)

export type TerminalFileAudit = {
  /** `file:line` of every write whose text holds a bare line feed. */
  bareLineFeeds: string[]
  /** Files that write into a terminal or import an xterm module and are not on the audited list. */
  unaudited: string[]
  /** Audited files that no longer write into a terminal or import an xterm module. */
  stale: string[]
}

/**
 * `files` maps a path to its source. A file is a terminal file when it has a write sink or imports
 * an xterm module; every one of them must be in `audited`, and every audited file must still be one.
 */
export function auditTerminalFiles(
  files: ReadonlyMap<string, string>,
  audited: ReadonlySet<string>,
  notTerminalWriters: ReadonlySet<string> = new Set(),
): TerminalFileAudit {
  const bareLineFeeds: string[] = []
  const terminalFiles: string[] = []
  for (const [name, source] of files) {
    if (!MAY_HOLD_TERMINAL.test(source)) {
      continue
    }
    const sites = notTerminalWriters.has(name) ? [] : findTerminalWriteSites(source, name)
    if (sites.length > 0 || importsXterm(source, name)) {
      terminalFiles.push(name)
    }
    bareLineFeeds.push(
      ...sites.filter(site => site.bareLineFeed).map(site => `${name}:${site.line} ${site.sink}`),
    )
  }
  return {
    bareLineFeeds,
    unaudited: terminalFiles.filter(name => !audited.has(name)).sort(),
    stale: [...audited].filter(name => !terminalFiles.includes(name)).sort(),
  }
}
